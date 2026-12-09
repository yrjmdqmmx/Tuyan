import { SitePageShell } from './LeaderboardRoot.jsx'
import { ChangelogPage } from './ChangelogPage.jsx'

export { ChangelogPage }

// The routed workspace loads ChangelogPage.jsx on its own; this standalone
// site shell keeps the legacy header and account dialogs out of that chunk.
export default function ChangelogRoot(props) { return <SitePageShell {...props} section="changelog"><ChangelogPage/></SitePageShell> }
