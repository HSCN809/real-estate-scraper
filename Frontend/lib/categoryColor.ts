// İmar planı lejantı: her kategori ailesi kendi imar rengini taşır (kat_karsiligi_arsa arsa, devren_isyeri işyeri gibi).
export const CATEGORY_COLOR: [string, string][] = [
    ['arsa', '#6DAA4F'],
    ['isyeri', '#D9473A'],
    ['turistik', '#E8893A'],
    ['devremulk', '#8E6FB5'],
    ['konut', '#F2D649'],
    ['gunluk', '#F2D649'],
];
export const colorOf = (id: string) => CATEGORY_COLOR.find(([key]) => id.includes(key))?.[1] ?? '#B8B8B0';
