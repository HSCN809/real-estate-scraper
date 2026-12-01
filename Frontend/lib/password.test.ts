import { describe, expect, it } from 'vitest';
import { passwordRuleError } from './password';

describe('passwordRuleError', () => {
    it('returns the first broken rule', () => {
        expect(passwordRuleError('Ab1')).toBe('Şifre en az 8 karakter olmalıdır');
        expect(passwordRuleError('abcdefg1')).toBe('Şifre en az bir büyük harf içermelidir');
        expect(passwordRuleError('ABCDEFG1')).toBe('Şifre en az bir küçük harf içermelidir');
        expect(passwordRuleError('Abcdefgh')).toBe('Şifre en az bir rakam içermelidir');
    });

    it('accepts a valid password', () => {
        expect(passwordRuleError('Abcdefg1')).toBeUndefined();
    });
});
