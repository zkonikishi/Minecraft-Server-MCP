export const playerLocales = ['zh_cn', 'en_us', 'zh_tw', 'zh_hk', 'zh_mo'] as const;
export type PlayerLocale = typeof playerLocales[number];
