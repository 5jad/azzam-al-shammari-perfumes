export const STATUSES = { new: 'جديد', confirmed: 'مؤكد', cancelled: 'ملغي' } as const
export type Status = keyof typeof STATUSES
