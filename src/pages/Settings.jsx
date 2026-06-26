import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { useToast } from '../contexts/ToastContext';
import { sanitizeReviewSmsTemplate } from '../utils/smsLinks';

const Settings = () => {
  const location = useLocation();
  const addToast = useToast();
  const [activeTab, setActiveTab] = useState('workspace');
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');

  // Workspace State
  const [businessName, setBusinessName] = useState('');
  const [gmbUrl, setGmbUrl] = useState('');
  const [fiveStarMode, setFiveStarMode] = useState('sms');
  const [recoveryEmail, setRecoveryEmail] = useState('');

  // Public Branding State
  const [logoUrl, setLogoUrl] = useState('');
  const [businessWebsite, setBusinessWebsite] = useState('');
  const [businessPhone, setBusinessPhone] = useState('');
  const [businessAddress, setBusinessAddress] = useState('');
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);

  // Templates State
  const DEFAULT_INVITE_SMS = 'Hello, Welcome to {{business_name}} Members Club. Please review us here and share your experience with us: {{review_link}}';
  const [inviteSms, setInviteSms] = useState(DEFAULT_INVITE_SMS);
  const [rewardSms, setRewardSms] = useState('Hi {{client_name}}! Thanks for the 5-stars. Here is our official Google link: {{google_link}}');
  const [followUpSms, setFollowUpSms] = useState('');
  const [followUpDays, setFollowUpDays] = useState(7);
  const [birthdaySms, setBirthdaySms] = useState('');

  useEffect(() => {
    // Intercept exact routing tab from global navigation components
    const params = new URLSearchParams(location.search);
    if (params.get('tab')) {
      setActiveTab(params.get('tab'));
    }
  }, [location.search]);

  useEffect(() => {
    const fetchBusiness = async () => {
       const { data: { session } } = await supabase.auth.getSession();
       if (!session) return;
       const { data } = await supabase.from('businesses').select('*').eq('id', session.user.id).single();
       if (data) {
         setBusinessName(data.name || '');
         setGmbUrl(data.gmb_url || '');
         setFiveStarMode(data.five_star_mode === 'redirect' ? 'redirect' : 'sms');
         setRecoveryEmail(data.recovery_email || '');
         setInviteSms(sanitizeReviewSmsTemplate(data.invite_sms || data.welcome_sms || data.review_sms || DEFAULT_INVITE_SMS));
         setRewardSms(data.reward_sms || 'Hi {{client_name}}! Thanks for the 5-stars. Here is our official Google link: {{google_link}}');
         setFollowUpSms(sanitizeReviewSmsTemplate(data.follow_up_sms || ''));
         setFollowUpDays(data.follow_up_days || 7);
         setBirthdaySms(data.birthday_sms || '');
         setBrandColor(data.brand_color || '#00a84d');
         setLogoUrl(data.logo_url || '');
         setBusinessWebsite(data.business_website || '');
         setBusinessPhone(data.business_phone || '');
         setBusinessAddress(data.business_address || '');
       }
    }
    fetchBusiness();
  }, []);

  // Branding State
  const [brandColor, setBrandColor] = useState('#00a84d');

  const handleLogoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      addToast("Please choose an image file (PNG or JPG).", "error");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      addToast("Logo must be under 2MB.", "error");
      return;
    }
    setIsUploadingLogo(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Not authenticated.");
      const ext = file.name.split('.').pop().toLowerCase();
      // Store under <userId>/logo.<ext> so the storage policy (folder = uid) allows it.
      const path = `${session.user.id}/logo.${ext}`;
      const { error: upErr } = await supabase.storage.from('logos').upload(path, file, { upsert: true, cacheControl: '3600' });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('logos').getPublicUrl(path);
      // Cache-bust so the new image shows immediately
      setLogoUrl(`${pub.publicUrl}?v=${Date.now()}`);
      addToast("Logo uploaded. Click Save Configuration to apply.", "success");
    } catch (err) {
      addToast(err.message || "Logo upload failed.", "error");
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    
    try {
      const { data: { session } } = await supabase.auth.getSession();
      
      const payload = {
         name: businessName,
         gmb_url: gmbUrl,
         five_star_mode: fiveStarMode,
         recovery_email: recoveryEmail,
         invite_sms: sanitizeReviewSmsTemplate(inviteSms),
         reward_sms: rewardSms,
         follow_up_sms: sanitizeReviewSmsTemplate(followUpSms),
         follow_up_days: followUpDays,
         birthday_sms: birthdaySms,
         brand_color: brandColor,
         logo_url: logoUrl,
         business_website: businessWebsite,
         business_phone: businessPhone,
         business_address: businessAddress
      };
      
      // CACHE INVALIDATION: If they change their agency name, wipe the Google Lock so it fetches instantly
      payload.google_last_synced_at = null;

      const { error } = await supabase.from('businesses').update(payload).eq('id', session.user.id);
      
      if (error) {
        if (error.code === '23505') throw new Error("This Sender ID is already taken. Please choose another.");
        throw error;
      }
      
      setSaveMessage('Platform settings saved securely to Database.');
    } catch (err) {
      addToast("Failed to retrieve workspace configuration arrays.", "error");
      setSaveMessage(err.message || 'Error saving configurations.');
    } finally {
      setIsSaving(false);
      setTimeout(() => setSaveMessage(''), 4000);
    }
  };

  return (
    <div className="flex flex-col gap-8 flex-1">
      
      <div className="flex justify-between items-end">
        <div>
          <h1 className="text-display-xl mb-1">Platform Settings</h1>
          <p className="text-body" style={{ fontSize: '1.05rem', marginTop: '0.25rem' }}>
            Configure your brand, routing channels, and automated SMS templates.
          </p>
        </div>
        {saveMessage && <div className="tag-light-green">{saveMessage}</div>}
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        
        {/* Navigation Tabs */}
        <div className="settings-tabs" style={{ display: 'flex', borderBottom: '1px solid var(--outline-variant)', backgroundColor: 'var(--surface-container-lowest)' }}>
          <button 
            onClick={() => setActiveTab('workspace')}
            style={{ 
              flex: 1, padding: '1.25rem', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '1rem',
              backgroundColor: activeTab === 'workspace' ? 'white' : 'transparent',
              color: activeTab === 'workspace' ? 'var(--primary-dark)' : 'var(--on-surface-variant)',
              borderBottom: activeTab === 'workspace' ? '3px solid var(--primary)' : '3px solid transparent'
            }}
          >
            Core Workspace
          </button>
          <button 
            onClick={() => setActiveTab('templates')}
            style={{ 
              flex: 1, padding: '1.25rem', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '1rem',
              backgroundColor: activeTab === 'templates' ? 'white' : 'transparent',
              color: activeTab === 'templates' ? 'var(--primary-dark)' : 'var(--on-surface-variant)',
              borderBottom: activeTab === 'templates' ? '3px solid var(--primary)' : '3px solid transparent'
            }}
          >
            SMS Templates
          </button>
          <button 
            onClick={() => setActiveTab('branding')}
            style={{ 
              flex: 1, padding: '1.25rem', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '1rem',
              backgroundColor: activeTab === 'branding' ? 'white' : 'transparent',
              color: activeTab === 'branding' ? 'var(--primary-dark)' : 'var(--on-surface-variant)',
              borderBottom: activeTab === 'branding' ? '3px solid var(--primary)' : '3px solid transparent'
            }}
          >
            Public Branding
          </button>
          <button 
            onClick={() => setActiveTab('link')}
            style={{ 
              flex: 1, padding: '1.25rem', border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: '1rem',
              backgroundColor: activeTab === 'link' ? 'white' : 'transparent',
              color: activeTab === 'link' ? 'var(--primary-dark)' : 'var(--on-surface-variant)',
              borderBottom: activeTab === 'link' ? '3px solid var(--primary)' : '3px solid transparent'
            }}
          >
            My Public Link
          </button>
        </div>

        {/* Content Area */}
        <form onSubmit={handleSave} style={{ padding: '2.5rem' }}>
          
          {/* TAB 1: WORKSPACE */}
          {activeTab === 'workspace' && (
            <div className="flex flex-col gap-6 max-w-lg mx-auto" style={{ maxWidth: '700px' }}>
              <div>
                <h2 className="text-title-lg mb-2">Workspace Configuration</h2>
                <p className="text-body mb-6">Manage where your core routing directs data.</p>
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>Google My Business Review URL*</label>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>This is where 5-star clients are automatically redirected. <a href="#" style={{ color: 'var(--primary)' }}>Find my GMB link</a>.</p>
                <input 
                  type="url" 
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--primary)', outline: 'none', width: '100%', backgroundColor: 'var(--surface-container-low)' }}
                  value={gmbUrl}
                  onChange={(e) => setGmbUrl(e.target.value)}
                  required
                />
              </div>

              <div className="flex flex-col gap-2 mt-2">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>5-Star Flow</label>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>Choose what happens the moment a client taps 5 stars on your review page.</p>

                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', padding: '1rem', borderRadius: '0.75rem', cursor: 'pointer', border: `2px solid ${fiveStarMode === 'sms' ? 'var(--primary)' : 'var(--outline-variant)'}`, backgroundColor: fiveStarMode === 'sms' ? 'var(--surface-container-lowest)' : 'transparent' }}>
                  <input type="radio" name="fiveStarMode" value="sms" checked={fiveStarMode === 'sms'} onChange={() => setFiveStarMode('sms')} style={{ marginTop: '0.2rem' }} />
                  <div>
                    <div style={{ fontWeight: 700 }}>Text the Google link (default)</div>
                    <div className="text-label-sm" style={{ opacity: 0.75 }}>We send the client a follow-up SMS with your Google review link. They leave the review from their phone later.</div>
                  </div>
                </label>

                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', padding: '1rem', borderRadius: '0.75rem', cursor: 'pointer', border: `2px solid ${fiveStarMode === 'redirect' ? 'var(--primary)' : 'var(--outline-variant)'}`, backgroundColor: fiveStarMode === 'redirect' ? 'var(--surface-container-lowest)' : 'transparent' }}>
                  <input type="radio" name="fiveStarMode" value="redirect" checked={fiveStarMode === 'redirect'} onChange={() => setFiveStarMode('redirect')} style={{ marginTop: '0.2rem' }} />
                  <div>
                    <div style={{ fontWeight: 700 }}>Open Google instantly</div>
                    <div className="text-label-sm" style={{ opacity: 0.75 }}>The client is taken straight to your Google review page in the same tap. No follow-up SMS is sent in this mode.</div>
                  </div>
                </label>
              </div>

              <div className="flex flex-col gap-2 mt-2">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>Business Name*</label>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>This maps to the <code>{`{{business_name}}`}</code> variable across your templates.</p>
                <input 
                  type="text" 
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '100%' }}
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  required
                />
              </div>

              <div className="flex flex-col gap-2 mt-2">
                <label className="text-label-sm" style={{ fontWeight: 700, color: '#7a3a00' }}>Internal Recovery Alert Email</label>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>Who should be instantly emailed when a client submits a 1-4 star internal complaint?</p>
                <input 
                  type="email" 
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid #ffdcc8', outline: 'none', width: '100%', backgroundColor: '#fffcf9' }}
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  required
                />
              </div>
            </div>
          )}

          {/* TAB 2: TEMPLATES */}
          {activeTab === 'templates' && (
            <div className="flex flex-col gap-6 max-w-lg mx-auto" style={{ maxWidth: '700px' }}>
              <div>
                <h2 className="text-title-lg mb-2">Automated SMS Configuration</h2>
                <p className="text-body mb-6">Design the text messaging payloads sent via SMS. Use exact bracket syntax for dynamic tokens.</p>
              </div>

              <div className="flex gap-2 flex-wrap mb-4">
                <span className="tag-light-green" style={{ fontSize: '0.75rem', cursor: 'pointer' }}>{`{{client_name}}`}</span>
                <span className="tag-light-green" style={{ fontSize: '0.75rem', cursor: 'pointer' }}>{`{{business_name}}`}</span>
                <span className="tag-light-green" style={{ fontSize: '0.75rem', cursor: 'pointer' }}>{`{{review_link}}`}</span>
                <span className="tag-light-green" style={{ fontSize: '0.75rem', cursor: 'pointer' }}>{`{{google_link}}`}</span>
                <span className="tag-light-green" style={{ fontSize: '0.75rem', cursor: 'pointer' }}>{`{{unsubscribe_link}}`}</span>
              </div>

              <div className="flex flex-col gap-2 mt-4 relative" style={{ padding: '1rem', borderLeft: '4px solid var(--primary)', backgroundColor: 'var(--surface-container-lowest)' }}>
                <label className="text-label-sm" style={{ fontWeight: 700 }}>Invite Message</label>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>Sent immediately as a single message when a client is added. Use <code>{'{{review_link}}'}</code> for your Reviewzly rating page — do not paste your Google link here (Google links are sent automatically after a 5-star rating).</p>
                <textarea
                  rows="4"
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '100%', resize: 'vertical' }}
                  value={inviteSms}
                  onChange={(e) => setInviteSms(e.target.value)}
                  required
                />
                <span className="text-label-sm" style={{ alignSelf: 'flex-end', opacity: 0.6 }}>{inviteSms.length} / 160 chars</span>
              </div>

              <div className="flex flex-col gap-2 mt-4 relative" style={{ padding: '1rem', borderLeft: '4px solid var(--primary)', backgroundColor: 'var(--surface-container-lowest)' }}>
                <div className="flex justify-between items-center mb-2">
                    <label className="text-label-sm" style={{ fontWeight: 700 }}>Follow-Up Reminder (Step 2)</label>
                    <div className="flex items-center gap-2">
                        <span className="text-label-sm">Delay Days:</span>
                        <input type="number" min="1" max="30" value={followUpDays} onChange={(e) => setFollowUpDays(Number(e.target.value))} style={{ padding: '0.25rem 0.5rem', width: '60px', borderRadius: '0.25rem', border: '1px solid var(--outline)' }} />
                    </div>
                </div>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>Automatically fired if they haven't clicked the link in X days.</p>
                <textarea 
                  rows="3"
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '100%', resize: 'vertical' }}
                  value={followUpSms}
                  onChange={(e) => setFollowUpSms(e.target.value)}
                  placeholder="Leave blank to disable follow-up"
                />
                <span className="text-label-sm" style={{ alignSelf: 'flex-end', opacity: 0.6 }}>{followUpSms.length} / 160 chars</span>
              </div>

              <div className="flex flex-col gap-2 mt-4">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>5-Star Reward Google Link Payload</label>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>The 2nd automated SMS that fires specifically when they tap '5-Star'. Must contain `{`{{google_link}}`}`.</p>
                <textarea 
                  rows="4"
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '100%', resize: 'vertical' }}
                  value={rewardSms}
                  onChange={(e) => setRewardSms(e.target.value)}
                  required
                />
                <span className="text-label-sm" style={{ alignSelf: 'flex-end', opacity: 0.6 }}>{rewardSms.length} / 160 chars (1 SMS segment)</span>
              </div>

              <div className="flex flex-col gap-2 mt-4">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>Birthday Campaign Offer</label>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>Automatically fired on the client's registered Date of Birth.</p>
                <textarea 
                  rows="4"
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '100%', resize: 'vertical' }}
                  value={birthdaySms}
                  onChange={(e) => setBirthdaySms(e.target.value)}
                  required
                />
                 <span className="text-label-sm" style={{ alignSelf: 'flex-end', opacity: 0.6 }}>{birthdaySms.length} / 160 chars (1 SMS segment)</span>
              </div>
            </div>
          )}

          {/* TAB 3: BRANDING */}
          {activeTab === 'branding' && (
            <div className="flex flex-col gap-6 max-w-lg mx-auto" style={{ maxWidth: '700px' }}>
              <div>
                <h2 className="text-title-lg mb-2">Public Landing Appearance</h2>
                <p className="text-body mb-6">Customize what the client sees when they land on your internal `{`{{review_link}}`}`.</p>
              </div>

              <div className="flex flex-col gap-2">
                 <label className="text-label-sm" style={{ fontWeight: 700 }}>Brand Logo</label>
                 <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>Shown at the top of your public review page.</p>
                 <div className="flex items-center gap-6 mt-2" style={{ padding: '1.5rem', border: '1px dashed var(--outline-variant)', borderRadius: '1rem', backgroundColor: 'var(--surface-container-lowest)' }}>
                    <div style={{ width: '80px', height: '80px', borderRadius: '50%', backgroundColor: 'var(--surface-container-low)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0 }}>
                      {logoUrl
                        ? <img src={logoUrl} alt="Current Logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : <span style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--on-surface-variant)' }}>{(businessName || '?').charAt(0).toUpperCase()}</span>}
                    </div>
                    <div>
                      <label className="btn-primary" style={{ backgroundColor: 'white', color: 'var(--on-surface)', border: '1px solid var(--outline-variant)', cursor: isUploadingLogo ? 'wait' : 'pointer', display: 'inline-block' }}>
                        {isUploadingLogo ? 'Uploading...' : 'Upload New Image'}
                        <input type="file" accept="image/png,image/jpeg" onChange={handleLogoUpload} disabled={isUploadingLogo} style={{ display: 'none' }} />
                      </label>
                      <p className="text-label-sm mt-2" style={{ opacity: 0.6 }}>PNG or JPG, under 2MB. Square works best.</p>
                    </div>
                 </div>
              </div>

              <div className="flex flex-col gap-2 mt-4">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>Website</label>
                <input type="url" value={businessWebsite} onChange={(e) => setBusinessWebsite(e.target.value)} placeholder="https://yourbusiness.com"
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '100%' }} />
              </div>

              <div className="flex flex-col gap-2 mt-4">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>Public Phone Number</label>
                <input type="tel" value={businessPhone} onChange={(e) => setBusinessPhone(e.target.value)} placeholder="+44 7700 900000"
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '100%' }} />
              </div>

              <div className="flex flex-col gap-2 mt-4">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>Address</label>
                <textarea rows="2" value={businessAddress} onChange={(e) => setBusinessAddress(e.target.value)} placeholder="123 High Street, London, UK"
                  style={{ padding: '0.85rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '100%', resize: 'vertical' }} />
              </div>

              <div className="flex flex-col gap-2 mt-4">
                <label className="text-label-sm" style={{ fontWeight: 700 }}>Primary Brand Color</label>
                <p className="text-body mb-1" style={{ fontSize: '0.8rem', opacity: 0.8 }}>Used across the buttons and star rating highlights.</p>
                <div className="flex items-center gap-4">
                  <input 
                    type="color" 
                    value={brandColor}
                    onChange={(e) => setBrandColor(e.target.value)}
                    style={{ width: '48px', height: '48px', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '8px' }}
                  />
                  <input 
                    type="text" 
                    value={brandColor}
                    onChange={(e) => setBrandColor(e.target.value)}
                    style={{ padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--outline-variant)', outline: 'none', width: '120px', fontFamily: 'monospace' }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: PUBLIC LINK */}
          {activeTab === 'link' && (
            <div className="flex flex-col gap-6 max-w-lg mx-auto" style={{ maxWidth: '700px' }}>
              <div>
                <h2 className="text-title-lg mb-2">Your Review Capture URL</h2>
                <p className="text-body mb-6">This is your unique landing page. Whenever you send an SMS invite, the `{`{{review_link}}`}` token generates this URL.</p>
              </div>

              <div className="flex flex-col gap-2">
                 <label className="text-label-sm" style={{ fontWeight: 700 }}>Active Public Link</label>
                 <div className="flex items-center gap-2 mt-1">
                    <input 
                      type="text" 
                      readOnly
                      value={`${window.location.origin}/r/Xp9vD2`}
                      style={{ padding: '1rem', borderRadius: '0.5rem', border: '1px solid var(--primary)', width: '100%', backgroundColor: 'var(--surface-container-lowest)', fontWeight: 600, color: 'var(--primary-dark)' }}
                    />
                    <a href={`/r/Xp9vD2`} target="_blank" className="btn-primary" style={{ padding: '1rem 1.5rem', textDecoration: 'none', flexShrink: 0 }}>
                      Preview Live Flow
                    </a>
                 </div>
                 <p className="text-label-sm mt-2" style={{ opacity: 0.6 }}>Test the exact mobile experience your clients will see when rating your business.</p>
              </div>
            </div>
          )}

          {/* Universal Footer Action */}
          <div className="flex justify-end pt-8 mt-4 border-t" style={{ borderTop: '1px solid var(--outline-variant)', maxWidth: '700px', mx: 'auto' }}>
            <button type="submit" className="btn-primary" style={{ padding: '1rem 2.5rem', fontSize: '1.05rem' }} disabled={isSaving}>
              {isSaving ? 'Saving Changes...' : 'Save Configuration'}
            </button>
          </div>

        </form>

      </div>
    </div>
  );
};

export default Settings;
