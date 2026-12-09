import React from 'react';
import {createRoot} from 'react-dom/client';
import PlusPanel from '../components/PlusPanel.jsx';
import '../../../../packages/design-tokens/src/tokens.css';
import '../controls.css';
const root=document.getElementById('root');
const userId=root.dataset.user;
const role=root.dataset.role;
const mock=root.dataset.payment==='mock';
// Local acceptance preview: the same page frame as the workspace, minus the shell.
createRoot(root).render(<main className="tw-plus-page tw-plus-preview">
  <header className="tw-plus-preview-bar"><h1>图研 · Plus 上线准备</h1><span>{mock?'本地模拟数据 · 不连接支付平台 · 不调用模型':'爱猹收沙箱 · 模拟任务 · 未开放正式收款'}</span></header>
  {role!=='ordinary'&&<PlusPanel enabled userId={userId}/>}
</main>);
