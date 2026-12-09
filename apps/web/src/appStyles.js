// Global stylesheets shared by every HTML entry, in cascade order: tokens,
// controls, focus, recovery and the shared base. Page, dialog and feature
// styles are imported by the modules that render them, so they load with
// their lazy chunks instead of the first screen.
import '../../../packages/design-tokens/src/tokens.css';
import './controls.css';
import './components/menus.css';
import './focus.css';
import './components/appRecovery.css';
import './styles.css';
import './mobile-workbench.css';
