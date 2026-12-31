// Error reports and feedback over HTTP (issue #46): what the page and the production server
// (server/reports.ts) agree on. A page served by a game server sends the errors it runs into
// while no game socket is open to REPORT_ERROR_PATH, and the "Send feedback" box to
// REPORT_FEEDBACK_PATH, both on its own origin.

export const REPORT_ERROR_PATH = '/api/report/error';
export const REPORT_FEEDBACK_PATH = '/api/report/feedback';

/** Errors the server takes from one request (more are ignored). */
export const ERROR_BATCH_MAX = 6;
/** Longest feedback text (characters). */
export const FEEDBACK_TEXT_MAX = 500;
/** Largest request body either path reads (bytes): 6 errors with their stacks fit easily. */
export const REPORT_BODY_MAX = 32 * 1024;
