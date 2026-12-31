import { globalSite } from '../lib/siteEdition.js';

export default function WelcomeTypewriter({ nickname }) {
  const name = nickname?.trim();
  return <h2 className="tw-welcome-title">
    {globalSite ? (name ? `What will you draw today, ${name}?` : 'What will you draw today?')
      : `HI！${name ? name+'，' : ''}今天想绘制什么？`}
  </h2>;
}
