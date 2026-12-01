/** Şifre kurallarından ilk ihlal edileni döndürür (kayıt ve şifre değiştirme formları ortak kullanır). */
export function passwordRuleError(password: string): string | undefined {
    if (password.length < 8) return 'Şifre en az 8 karakter olmalıdır';
    if (!/[A-Z]/.test(password)) return 'Şifre en az bir büyük harf içermelidir';
    if (!/[a-z]/.test(password)) return 'Şifre en az bir küçük harf içermelidir';
    if (!/\d/.test(password)) return 'Şifre en az bir rakam içermelidir';
    return undefined;
}
