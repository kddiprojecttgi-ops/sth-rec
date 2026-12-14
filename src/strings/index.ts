import { en, type StringsSchema } from './en.ts';
import { my } from './my.ts';
import type { LanguageCode } from '../types/index.ts';

export const stringsByLanguage: Record<LanguageCode, StringsSchema> = {
  my,
  en,
};

export function getStrings(language: LanguageCode): StringsSchema {
  return stringsByLanguage[language] ?? my;
}

export type { StringsSchema };
