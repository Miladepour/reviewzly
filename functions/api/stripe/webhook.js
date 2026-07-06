// Verify Stripe's signature header using HMAC-SHA256 (Web Crypto, edge-compatible).
async function verifyStripeSignature(rawBody, sigHeader, secret) {
  if (!sigHeader || !secret) return false;
  const parts = Object.fromEntries(
    sigHeader.split(',').map(kv => kv.split('=').map(s => s.trim()))
  );
  const timestamp = parts.t;
  const expected = parts.v1;
  if (!timestamp || !expected) return false;

  // Reject events older than 5 minutes (replay window).
  const age = Math.floor(Date.now() / 1000) - Number(timestamp);
  if (!Number.isFinite(age) || Math.abs(age) > 300) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${timestamp}.${rawBody}`));
  const computed = [...new Uint8Array(sigBuf)].map(b => b.toString(16).padStart(2, '0')).join('');

  // Constant-time-ish comparison
  if (computed.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) diff |= computed.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// Module-scope replay cache (best-effort per edge instance).
const processedEvents = new Set();

function stripeResourceId(value) {
    if (!value) return null;
    if (typeof value === 'string') return value;
    if (typeof value === 'object' && typeof value.id === 'string') return value.id;
    return null;
}

function extractInvoiceSubscriptionId(invoice) {
    return stripeResourceId(invoice.subscription)
        || stripeResourceId(invoice.parent?.subscription_details?.subscription)
        || stripeResourceId(invoice.lines?.data?.[0]?.parent?.subscription_item_details?.subscription);
}

function extractRenewalMetadata(invoice, subscriptionObj) {
    const snapshot = invoice.parent?.subscription_details?.metadata || {};
    const live = subscriptionObj?.metadata || {};
    return {
        businessId: snapshot.business_id || live.business_id || null,
        creditAmount: parseInt(snapshot.credit_amount || live.credit_amount || '0', 10),
        planTier: snapshot.plan_tier || live.plan_tier || 'Active Tier',
    };
}

async function hasInvoiceGrant(invoiceId, supabaseUrl, serviceRole) {
    try {
        const res = await fetch(`${supabaseUrl}/rest/v1/stripe_invoice_grants?invoice_id=eq.${encodeURIComponent(invoiceId)}&select=invoice_id`, {
            headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` }
        });
        if (!res.ok) return false;
        const rows = await res.json();
        return Array.isArray(rows) && rows.length > 0;
    } catch {
        return false;
    }
}

async function recordInvoiceGrant(invoiceId, businessId, creditAmount, supabaseUrl, serviceRole) {
    await fetch(`${supabaseUrl}/rest/v1/stripe_invoice_grants`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            apikey: serviceRole,
            Authorization: `Bearer ${serviceRole}`,
            Prefer: 'return=minimal'
        },
        body: JSON.stringify({
            invoice_id: invoiceId,
            business_id: businessId,
            credit_amount: creditAmount
        })
    });
}

async function fulfillSubscriptionRenewal(invoice, env) {
    let subId = extractInvoiceSubscriptionId(invoice);

    if (!subId) {
        const invRes = await fetch(
            `https://api.stripe.com/v1/invoices/${invoice.id}?expand[]=parent.subscription_details.subscription`,
            { headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` } }
        );
        if (invRes.ok) {
            const freshInvoice = await invRes.json();
            subId = extractInvoiceSubscriptionId(freshInvoice);
            invoice = freshInvoice;
        }
    }

    const isInitialInvoice = invoice.billing_reason === 'subscription_create';
    if (!subId || isInitialInvoice) return;

    const subRes = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, {
        headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }
    });
    const subscriptionObj = subRes.ok ? await subRes.json() : {};
    const { businessId, creditAmount, planTier } = extractRenewalMetadata(invoice, subscriptionObj);

    if (!businessId) {
        throw new Error('CRITICAL: Stripe Webhook cannot find business_id in subscription metadata! Metadata missing.');
    }

    if (creditAmount <= 0) return;

    const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL;
    const serviceRole = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRole) {
        throw new Error('Cannot append credits: SUPABASE_SERVICE_ROLE_KEY is missing on Edge');
    }

    if (await hasInvoiceGrant(invoice.id, supabaseUrl, serviceRole)) return;

    const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/add_sms_credits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: serviceRole, Authorization: `Bearer ${serviceRole}` },
        body: JSON.stringify({ p_biz_id: businessId, p_amount: creditAmount })
    });

    if (!rpcRes.ok) {
        const rpcErr = await rpcRes.text();
        throw new Error('Supabase RPC failed to add credits: ' + rpcErr);
    }

    const patchRes = await fetch(`${supabaseUrl}/rest/v1/businesses?id=eq.${businessId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', apikey: serviceRole, Authorization: `Bearer ${serviceRole}` },
        body: JSON.stringify({
            stripe_customer_id: invoice.customer,
            stripe_subscription_id: subId,
            active_plan: planTier
        })
    });

    if (!patchRes.ok) {
        const patchErr = await patchRes.text();
        throw new Error('Supabase PATCH failed to bind identity: ' + patchErr);
    }

    await recordInvoiceGrant(invoice.id, businessId, creditAmount, supabaseUrl, serviceRole);

    if (env.RESEND_API_KEY && invoice.customer_email) {
        await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                from: 'Reviewzly Billing <billing@reviewzly.com>',
                to: [invoice.customer_email],
                subject: `Reviewzly Invoice - ${planTier}`,
                html: `
                    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                      <h2 style="color: #2e7d32;">Payment Received</h2>
                      <p>Hello,</p>
                      <p>Thank you for choosing Reviewzly. We have successfully processed your payment of <b>£${(invoice.amount_paid / 100).toFixed(2)}</b> for the ${planTier} plan. Your ${creditAmount} invites have instantly loaded and rolled over securely.</p>
                      <p style="margin-top: 2rem;">
                          <a href="${invoice.hosted_invoice_url}" style="background-color: #2e7d32; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">View or Download Official Invoice</a>
                      </p>
                      <p style="margin-top: 2rem; font-size: 0.85rem; color: #888;">If you have any questions, reach out to our network team.</p>
                    </div>
                `
            })
        });
    }
}

export async function onRequestPost({ request, env }) {
  try {
    const rawPayload = await request.clone().text();

    if (!env.STRIPE_SECRET_KEY) {
        return new Response(JSON.stringify({ error: "Webhook receiver offline." }), { status: 500 });
    }

    // 1. PRIMARY: verify the HMAC signature against the raw body.
    const sigHeader = request.headers.get('stripe-signature');
    const sigOk = await verifyStripeSignature(rawPayload, sigHeader, env.STRIPE_WEBHOOK_SECRET);
    if (!sigOk) {
        return new Response(JSON.stringify({ error: "Invalid webhook signature." }), { status: 400 });
    }

    let event;
    try {
        event = JSON.parse(rawPayload);
    } catch(e) {
        return new Response(JSON.stringify({ error: "Malformed payload structure" }), { status: 400 });
    }

    if (!event.id) {
        return new Response(JSON.stringify({ error: "No event identifier." }), { status: 400 });
    }

    // 2. REPLAY GUARD: ignore an event ID we've already processed this instance.
    if (processedEvents.has(event.id)) {
        return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200 });
    }

    // 3. SECONDARY: re-fetch the authentic event from Stripe so we act on Stripe's
    // copy (not the request body) — defends against any tampering past the signature.
    const verifyRes = await fetch(`https://api.stripe.com/v1/events/${event.id}`, {
        headers: { 'Authorization': `Bearer ${env.STRIPE_SECRET_KEY}` }
    });

    if (!verifyRes.ok) {
        return new Response(JSON.stringify({ error: "Event not recognized by Stripe." }), { status: 403 });
    }

    const verifiedEvent = await verifyRes.json();

    // Now safely process the authentically validated workflow
    if (verifiedEvent.type === 'invoice.payment_succeeded' || verifiedEvent.type === 'invoice.paid') {
        await fulfillSubscriptionRenewal(verifiedEvent.data.object, env);
    }

    // PRIMARY FULFILMENT: checkout.session.completed fires for EVERY completed
    // checkout — paid, £0 (100%-off coupon), subscription or one-time — and carries
    // our session metadata. Grant invites here for both modes so a fully-discounted
    // subscription (which may not emit invoice.payment_succeeded) still works.
    if (verifiedEvent.type === 'checkout.session.completed') {
        const session = verifiedEvent.data.object;
        const businessId = session.metadata?.business_id;
        const creditAmount = parseInt(session.metadata?.credit_amount || '0', 10);
        const planTier = session.metadata?.plan_tier || null;
        const isSubscription = session.mode === 'subscription';

        if (businessId && creditAmount > 0) {
            const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL;
            const serviceRole = env.SUPABASE_SERVICE_ROLE_KEY;
            if (!supabaseUrl || !serviceRole) {
                throw new Error("Cannot append invites: SUPABASE_SERVICE_ROLE_KEY missing on Edge");
            }

            const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/add_sms_credits`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'apikey': serviceRole, 'Authorization': `Bearer ${serviceRole}` },
                body: JSON.stringify({ p_biz_id: businessId, p_amount: creditAmount })
            });
            if (!rpcRes.ok) {
                const rpcErr = await rpcRes.text();
                throw new Error("Supabase RPC failed to add invites: " + rpcErr);
            }

            // For subscriptions, bind the plan + subscription id. For one-time
            // top-ups, only stamp the customer id (plan unchanged).
            const patchBody = { stripe_customer_id: session.customer };
            if (isSubscription) {
                patchBody.active_plan = planTier || 'Active Tier';
                if (session.subscription) patchBody.stripe_subscription_id = session.subscription;
            }
            await fetch(`${supabaseUrl}/rest/v1/businesses?id=eq.${businessId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', 'apikey': serviceRole, 'Authorization': `Bearer ${serviceRole}`, 'Prefer': 'return=minimal' },
                body: JSON.stringify(patchBody)
            });

            if (env.RESEND_API_KEY && session.customer_details?.email) {
                await fetch('https://api.resend.com/emails', {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        from: 'Reviewzly Billing <billing@reviewzly.com>',
                        to: [session.customer_details.email],
                        subject: isSubscription ? `Reviewzly - ${planTier || 'Subscription'}` : `Reviewzly Top-Up - ${creditAmount} invites`,
                        html: `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                                 <h2 style="color: #2e7d32;">${isSubscription ? 'Subscription Active' : 'Top-Up Received'}</h2>
                                 <p>Your payment of <b>£${(session.amount_total / 100).toFixed(2)}</b> has been processed and <b>${creditAmount} invites</b> have been added to your account.</p>
                               </div>`
                    })
                });
            }
        }
    }

    // Subscription cancelled (via Billing Portal or Stripe): clear the plan in our DB.
    if (verifiedEvent.type === 'customer.subscription.deleted') {
        const sub = verifiedEvent.data.object;
        const businessId = sub.metadata?.business_id;
        const customerId = sub.customer;
        const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL;
        const serviceRole = env.SUPABASE_SERVICE_ROLE_KEY;
        if (serviceRole && supabaseUrl && (businessId || customerId)) {
            const filter = businessId ? `id=eq.${businessId}` : `stripe_customer_id=eq.${customerId}`;
            await fetch(`${supabaseUrl}/rest/v1/businesses?${filter}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', 'apikey': serviceRole, 'Authorization': `Bearer ${serviceRole}`, 'Prefer': 'return=minimal' },
                body: JSON.stringify({ active_plan: null, stripe_subscription_id: null })
            });
        }
    }

    // Subscription plan changed via the Billing Portal: sync the new plan name.
    // (Invites for the new tier are granted by the renewal invoice; this just
    // keeps the displayed plan accurate.)
    if (verifiedEvent.type === 'customer.subscription.updated') {
        const sub = verifiedEvent.data.object;
        const businessId = sub.metadata?.business_id;
        const customerId = sub.customer;
        const planTier = sub.metadata?.plan_tier || null;
        const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL;
        const serviceRole = env.SUPABASE_SERVICE_ROLE_KEY;
        // Only sync when active and we can identify the row + plan.
        if (serviceRole && supabaseUrl && planTier && (businessId || customerId) && sub.status === 'active') {
            const filter = businessId ? `id=eq.${businessId}` : `stripe_customer_id=eq.${customerId}`;
            await fetch(`${supabaseUrl}/rest/v1/businesses?${filter}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', 'apikey': serviceRole, 'Authorization': `Bearer ${serviceRole}`, 'Prefer': 'return=minimal' },
                body: JSON.stringify({ active_plan: planTier, stripe_subscription_id: sub.id })
            });
        }
    }

    processedEvents.add(event.id);

    // Fast acknowledgement return
    return new Response(JSON.stringify({ received: true }), { status: 200 });

  } catch (err) {
    console.error("Webhook processing crash:", err);
    return new Response(JSON.stringify({ error: "Webhook processing error" }), { status: 500 });
  }
}
