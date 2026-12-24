import PlusPanel from '../components/PlusPanel.jsx';

export default function PlusPage({ userId, onSelectTask, apiBase = '', onOpenModels, onMembershipChange }) {
  return <div className="tw-plus-page"><PlusPanel onSelectTask={onSelectTask} enabled userId={userId} apiBase={apiBase} onOpenModels={onOpenModels} onMembershipChange={onMembershipChange}/></div>;
}
