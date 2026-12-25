import { supportEmail, globalSite } from '../lib/siteEdition.js';
import { useAppLocale } from './BenchmarkLocale.jsx'
import { useState } from 'react';
import { X } from 'lucide-react';
import { appPath } from '../appPaths';
import AccessibleDialog from './AccessibleDialog.jsx';
import './toolDialogs.css';

export default function ContactDialog({ open, onClose }) {
  const { t } = useAppLocale()
  const [qrFailed, setQrFailed] = useState(false);
  return <AccessibleDialog open={open} onClose={onClose} labelledBy="contact-dialog-title" className="contact-dialog" backdropClassName="feedback-dialog-backdrop">
    <button type="button" className="contact-dialog-close" aria-label={t("关闭")} onClick={onClose} data-autofocus><X size={18} /></button>
    <h2 id="contact-dialog-title">{t("联系作者")}</h2>
    {globalSite ? <a href={`mailto:${supportEmail}`}>{supportEmail}</a> : <>
    <p>{t("使用中有任何问题、建议或合作意向，欢迎扫码添加作者微信。")}</p>
    {qrFailed ? <div className="contact-qr-fallback">{t("二维码即将上线，可先点顶栏「意见反馈」联系作者。")}</div>
      : <img className="contact-qr" src={appPath('/contact-qr.png')} alt={t("作者微信二维码（赵）")} onError={() => setQrFailed(true)} />}
    </>}
  </AccessibleDialog>;
}
