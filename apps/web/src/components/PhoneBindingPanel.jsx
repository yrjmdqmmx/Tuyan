import { useState } from 'react';
import { Check, Smartphone } from 'lucide-react';
import { usePhoneAuth } from '../hooks/usePhoneAuth.js';
import PhoneCodeForm from './PhoneCodeForm.jsx';
import './social-identity.css';

// Shares the account-settings identity row with GitHub / Google / WeChat.
export default function PhoneBindingPanel({apiBase,userId}) {
  const controller=usePhoneAuth(apiBase,userId),[editing,setEditing]=useState(false);
  if(!controller.status.available)return null;
  const linked=controller.status.linked;
  return <section className="social-identity-account phone-binding-panel" aria-label="手机号登录">
    <div className="social-identity-brand"><span className="phone-binding-mark" aria-hidden="true"><Smartphone size={18}/></span><h3>手机号</h3></div>
    <div className="social-identity-actions">
      {linked?<p className="social-identity-linked" role="status"><Check size={16} aria-hidden="true"/>{controller.status.maskedPhone} · 已绑定</p>
        :editing?<button type="button" className="social-identity-cancel" onClick={()=>setEditing(false)}>取消</button>
        :<button type="button" className="social-identity-action" onClick={()=>setEditing(true)}>绑定手机号</button>}
    </div>
    {!linked&&editing&&<div className="phone-binding-form"><PhoneCodeForm controller={controller} purpose="link" onVerified={async()=>{await controller.refresh();setEditing(false);}}/></div>}
  </section>;
}
