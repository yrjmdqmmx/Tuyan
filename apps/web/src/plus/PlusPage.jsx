import PlusPanel from '../components/PlusPanel.jsx';

// Standalone admin-only subscription page. Loaded lazily from the page slot,
// so the task shell and ordinary accounts never download this chunk.
export default function PlusPage({ userId, apiBase = '', onOpenModels, onMembershipChange }) {
  return <div className="tw-plus-page"><PlusPanel enabled userId={userId} apiBase={apiBase} onOpenModels={onOpenModels} onMembershipChange={onMembershipChange}/></div>;
}
