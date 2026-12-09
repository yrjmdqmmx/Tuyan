// Storage identities the workspace needs before the model runtime (catalog,
// audit and routing in workspaceModels.js) loads; workspaceModels re-exports them.
export const emptyLibrary = () => ({ revision: 0, connections: [], models: [] });
export const browserCredentialKey = (base, user, connection) => `tuyan.workspace-connection.v1:${base}:${user || 'guest'}:${connection.id}:${connection.provider}:${connection.region || 'global'}${connection.custom ? ':' + JSON.stringify(connection.custom) : ''}${connection.provider === 'bailian' && connection.bailian ? ':' + JSON.stringify(connection.bailian) : ''}`;
