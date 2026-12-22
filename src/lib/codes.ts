export const PRODUCT_CODE_RE = /^[A-Z]{1,6}-[0-9]{1,6}$/
export const isProductCode = (s: string): boolean => PRODUCT_CODE_RE.test(s)
export const nextCode = (prefix: string, last: number): string => `${prefix}-${String(last + 1).padStart(4, '0')}`
/** Size-specific barcode, mirroring the database rule: CODE-SIZE[-COLOUR]. */
export function variantBarcode(code: string, size?: string | null, colour?: string | null): string {
  const clean = (v?: string | null) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return [code, clean(size), clean(colour)].filter(Boolean).join('-')
}
export const SIZE_PRESETS = {
  Apparel: ['S', 'M', 'L', 'XL', 'XXL'],
  Numeric: ['36', '38', '40', '42', '44'],
  'Free size': ['Free Size'],
  'No size': [] as string[],
}
export const LABEL_SIZES = {
  '50x30': { w: 50, h: 30, cols: 1, label: '50 × 30 mm' },
  '40x25': { w: 40, h: 25, cols: 1, label: '40 × 25 mm' },
  '58x40': { w: 58, h: 40, cols: 1, label: '58 × 40 mm' },
  a4: { w: 70, h: 37, cols: 3, label: 'A4 sheet, 3 × 8 (70 × 37 mm)' },
} as const
export type LabelSize = keyof typeof LABEL_SIZES
