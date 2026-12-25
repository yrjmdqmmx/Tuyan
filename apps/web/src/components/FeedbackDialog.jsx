import { ui } from '../lib/siteText.js';
import AccessibleDialog from './AccessibleDialog.jsx';
import ControlField from './ControlField.jsx';
import { useAppLocale } from './BenchmarkLocale.jsx'
import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, MessageSquare, Send, X } from 'lucide-react';
import { formatErrorMessage } from '../utils';
import './toolDialogs.css';

const FEEDBACK_CATEGORIES = [
  ['bug', ui('问题反馈')],
  ['feature', ui('功能建议')],
  ['experience', ui('体验意见')],
  ['other', ui('其他')],
];

export default function FeedbackDialog({ open, isSubmitting, error, success, onClose, onSubmit }) {
  const { t } = useAppLocale()
  const [category, setCategory] = useState('experience');
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  // A submission in flight keeps the dialog open (Escape and backdrop).
  const submittingRef = useRef(false);
  submittingRef.current = isSubmitting;
  const requestClose = () => { if (!submittingRef.current) onClose(); };

  if (!open) return null;

  async function submitFeedback(event) {
    event.preventDefault();
    const submitted = await onSubmit({ category, message, contact });
    if (submitted) setMessage('');
  }

  const messageLength = message.trim().length;
  const canSubmit = messageLength >= 1 && messageLength <= 2000 && !isSubmitting;

  return (
    <AccessibleDialog open={open} onClose={requestClose} labelledBy="feedback-title" className="feedback-dialog" backdropClassName="feedback-dialog-backdrop">
        <div className="feedback-dialog-head">
          <div className="section-head">
            <MessageSquare size={20} />
            <h2 id="feedback-title">{t("意见反馈")}</h2>
          </div>
          <button type="button" className="feedback-close-button" onClick={requestClose} aria-label={t("关闭意见反馈")} disabled={isSubmitting} data-autofocus>
            <X size={18} />
          </button>
        </div>

        <form className="feedback-form" onSubmit={submitFeedback}>
          <div className="field">
            <span>{t("类别")}</span>
            <div className="segmented feedback-category-switch">
              {FEEDBACK_CATEGORIES.map(([id, label]) => (
                <button type="button" key={id} className={category === id ? 'active' : ''} onClick={() => setCategory(id)}>
                  {t(label)}
                </button>
              ))}
            </div>
          </div>

          <ControlField className="field" label={<span>{t("反馈内容")}</span>}><textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={2000}
              rows={7}
              placeholder={t("描述遇到的问题、期望的功能或使用体验。")}
            />
            <small className="field-help">{messageLength}/2000</small>
          </ControlField>

          <ControlField className="field" label={<span>{t("联系方式")}</span>}><input
              value={contact}
              onChange={(event) => setContact(event.target.value)}
              maxLength={300}
              placeholder={t("可选：邮箱、微信或其他联系方式")}
            />
          </ControlField>

          <button className="primary-button" type="submit" disabled={!canSubmit}>
            {isSubmitting ? <Loader2 className="spin" size={18} /> : <Send size={18} />}{t("提交反馈")}</button>
          {success ? <div className="success-line"><CheckCircle2 size={16} />{t(" 反馈已提交，感谢你的意见。")}</div> : null}
          {error ? <div className="error-line"><AlertTriangle size={16} /> {formatErrorMessage(error)}</div> : null}
        </form>
    </AccessibleDialog>
  );
}
