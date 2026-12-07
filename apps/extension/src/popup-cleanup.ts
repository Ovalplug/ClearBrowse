import { normalizeDnrDomain } from './compiler.js';
import type { PopupCleanupRecipe } from './types.js';

export const MAX_POPUP_RECIPES = 100;
export const MAX_POPUP_SELECTOR_CHARACTERS = 512;

const recipeFields = [
  'schemaVersion',
  'domain',
  'popupSelector',
  'removeHtmlClasses',
  'release',
] as const;
const releaseFields = [
  'bodyPosition',
  'bodyOverflow',
  'bodyWidth',
  'htmlOverflow',
  'bodyAriaHidden',
  'htmlAriaHidden',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).every((field) => fields.includes(field));
}

function validClassName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 80 &&
    /^[A-Za-z0-9_-]+$/u.test(value)
  );
}

export function validPopupSelector(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_POPUP_SELECTOR_CHARACTERS
  ) {
    return false;
  }
  const stableValue = '[A-Za-z0-9_.:-]+';
  const idSelector = new RegExp(`^\\[id="${stableValue}"\\]$`, 'u');
  const attributeSelector = new RegExp(
    `^[a-z][a-z0-9-]*\\[(?:data-testid|data-qa|aria-labelledby)="${stableValue}"\\]$`,
    'u',
  );
  return idSelector.test(value) || attributeSelector.test(value);
}

export function validatePopupCleanupRecipe(value: unknown): PopupCleanupRecipe | null {
  if (!isRecord(value) || !onlyFields(value, recipeFields)) return null;
  if (
    value.schemaVersion !== 1 ||
    typeof value.domain !== 'string' ||
    normalizeDnrDomain(value.domain) !== value.domain ||
    !validPopupSelector(value.popupSelector) ||
    !Array.isArray(value.removeHtmlClasses) ||
    value.removeHtmlClasses.length > 20 ||
    !value.removeHtmlClasses.every(validClassName) ||
    !isRecord(value.release) ||
    !onlyFields(value.release, releaseFields) ||
    !releaseFields.every(
      (field) => typeof (value.release as Record<string, unknown>)[field] === 'boolean',
    )
  ) {
    return null;
  }
  return {
    schemaVersion: 1,
    domain: value.domain,
    popupSelector: value.popupSelector,
    removeHtmlClasses: [...new Set(value.removeHtmlClasses)],
    release: {
      bodyPosition: value.release.bodyPosition as boolean,
      bodyOverflow: value.release.bodyOverflow as boolean,
      bodyWidth: value.release.bodyWidth as boolean,
      htmlOverflow: value.release.htmlOverflow as boolean,
      bodyAriaHidden: value.release.bodyAriaHidden as boolean,
      htmlAriaHidden: value.release.htmlAriaHidden as boolean,
    },
  };
}

export function validatePopupCleanupRecipes(value: unknown): readonly PopupCleanupRecipe[] | null {
  if (!Array.isArray(value) || value.length > MAX_POPUP_RECIPES) return null;
  const recipes: PopupCleanupRecipe[] = [];
  for (const entry of value) {
    const recipe = validatePopupCleanupRecipe(entry);
    if (!recipe) return null;
    recipes.push(recipe);
  }
  const domains = recipes.map((recipe) => recipe.domain);
  if (new Set(domains).size !== domains.length) return null;
  return recipes;
}
