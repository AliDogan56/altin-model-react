export type InlineLink = { text: string; href: string };
export function parseInline(text: string): (string | InlineLink)[];
export function plainInline(text: string): string;
export function inlineLinks(text: string): InlineLink[];
