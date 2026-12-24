export type PunchKind = 'oct' | 'rect' | 'oval';
export type Punch = { kind: PunchKind; label: string; w: number; h: number; fontSize: number; points: string | null; textY: number; letterSpacing: number };
export function punch(kind: PunchKind, label: string, height: number): Punch;
export function punchSvg(kind: PunchKind, label: string, height: number, struck?: boolean): string;
export function stampDate(iso: string): string;
export function rulerPercent(weight: number): number;
export const RULER_THRESHOLD: number;
export function headerMarks(rows: { oofRows: number }[], isoDate: string): [PunchKind, string][];
