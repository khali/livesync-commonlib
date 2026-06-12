export interface PouchErrorTemplate {
    status: number;
    name: string;
    message: string;
    error?: boolean;
    reason?: string;
}

export const MISSING_DOC: PouchErrorTemplate;
export const UNKNOWN_ERROR: PouchErrorTemplate;

export function createError(error: PouchErrorTemplate, reason?: string): Error & PouchErrorTemplate;
