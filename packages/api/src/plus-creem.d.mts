type Environment = Record<string, string | undefined>;
type Moderator = (userId: string, key: string, prompt: string) => Promise<{moderationId: string, moderationDecision: 'allow'}>;
export function assertCreemEdition(env: Environment): void;
export function createCreemModerator(env: Environment, fetchImpl?: typeof fetch): Moderator | undefined;
export function requireScreen(moderator: Moderator | undefined, userId: string, key: string, prompt: string): ReturnType<Moderator>;
export function creemError(code: string, status?: number): Error & {code: string, status: number};
export function createCreemTransport(env: Environment, fetchImpl?: typeof fetch): (path: string, body?: unknown) => Promise<Record<string, unknown>>;
