/**
 * Barrel for the API contract. Foundation types live in ./common; each
 * feature slice owns ./now, ./timesheet, ./stats and ./settings and
 * exports its DTOs from there (import them from their own module).
 */

export * from "./common";
export * from "./convert";
