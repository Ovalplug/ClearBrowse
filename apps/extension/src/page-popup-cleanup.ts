import { validatePopupCleanupRecipe } from './popup-cleanup.js';
import type { PopupCandidate, PopupCleanupRecipe, PopupCleanupResult } from './types.js';

interface PopupElementSnapshot {
  readonly element: Element;
  readonly parent: Node;
  readonly nextSibling: ChildNode | null;
}

interface PageSnapshot {
  readonly bodyPosition: CssPropertySnapshot | null;
  readonly bodyOverflow: CssPropertySnapshot | null;
  readonly bodyWidth: CssPropertySnapshot | null;
  readonly htmlOverflow: CssPropertySnapshot | null;
  readonly htmlClassesPresent: readonly string[];
  readonly bodyAriaHidden: string | null;
  readonly htmlAriaHidden: string | null;
  readonly bodyInert: boolean;
  readonly htmlInert: boolean;
  readonly removed: readonly PopupElementSnapshot[];
}

interface CssPropertySnapshot {
  readonly value: string;
  readonly priority: string;
}

interface RuntimeSnapshot {
  readonly recipe: PopupCleanupRecipe;
  readonly page: PageSnapshot;
}

const candidates = new Map<string, Element>();
let nextCandidateId = 1;
const runtimeSnapshots: RuntimeSnapshot[] = [];

function visible(element: Element): boolean {
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return (
    style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
  );
}

function looksModal(element: Element): boolean {
  const role = element.getAttribute('role');
  if (role !== 'dialog' && element.getAttribute('aria-modal') !== 'true') return false;
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  const positioned =
    style.position === 'fixed' ||
    style.position === 'absolute' ||
    element.querySelector(':scope > iframe') !== null;
  const coversPage =
    rect.width >= innerWidth * 0.5 ||
    rect.height >= innerHeight * 0.5 ||
    (rect.width >= 240 && rect.height >= 160);
  return positioned && coversPage;
}

function elementSelector(element: Element): string | null {
  const safeAttributeValue = /^[A-Za-z0-9_.:-]+$/u;
  if (element.id && safeAttributeValue.test(element.id)) {
    const idSelector = `[id="${element.id}"]`;
    if (document.querySelectorAll(idSelector).length === 1) return idSelector;
  }
  const stableAttributes = ['data-testid', 'data-qa', 'aria-labelledby'];
  for (const attribute of stableAttributes) {
    const value = element.getAttribute(attribute);
    if (!value || !safeAttributeValue.test(value)) continue;
    const selector = `${element.tagName.toLowerCase()}[${attribute}="${value}"]`;
    if (document.querySelectorAll(selector).length === 1) return selector;
  }
  return null;
}

function candidateLabel(element: Element): string {
  const labelledBy = element.getAttribute('aria-labelledby');
  const labelledText = labelledBy ? document.getElementById(labelledBy)?.textContent : null;
  const iframeTitle = element.querySelector('iframe[title]')?.getAttribute('title');
  const text =
    element.getAttribute('aria-label') ?? labelledText ?? iframeTitle ?? element.textContent;
  const normalized = (text ?? '').replace(/\s+/gu, ' ').trim();
  return normalized ? normalized.slice(0, 96) : `${element.tagName.toLowerCase()} popup`;
}

function isAccessGate(element: Element): boolean {
  const text = (element.getAttribute('aria-label') ?? element.textContent ?? '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
  if (!text) return false;
  return /\b(?:reject\s*(?:&|and)\s*pay|pay\s*to\s*reject|subscribe\s+to\s+(?:read|continue)|sign\s+in\s+to\s+continue|log\s+in\s+to\s+continue|paywall)\b/iu.test(
    text,
  );
}

export function findPopupCandidates(root: ParentNode = document): readonly PopupCandidate[] {
  candidates.clear();
  const elements = root.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open]');
  const result: PopupCandidate[] = [];
  for (const element of elements) {
    if (!(element instanceof HTMLElement) || !visible(element) || !looksModal(element)) continue;
    if (!elementSelector(element)) continue;
    const id = `popup-${nextCandidateId++}`;
    candidates.set(id, element);
    result.push({
      id,
      label: candidateLabel(element),
      tagName: element.tagName.toLowerCase(),
    });
  }
  return result;
}

export function detectPopupStatus(root: ParentNode = document): {
  readonly status: 'NOT_DETECTED' | 'DETECTED';
  readonly candidates: readonly PopupCandidate[];
} {
  const detected = findPopupCandidates(root);
  return {
    status: detected.length > 0 ? 'DETECTED' : 'NOT_DETECTED',
    candidates: detected,
  };
}

function cssDeclaration(element: Element, property: string): string {
  return getComputedStyle(element).getPropertyValue(property).trim().toLowerCase();
}

function cssPropertySnapshot(element: Element, property: string): CssPropertySnapshot {
  return {
    value: (element as HTMLElement).style.getPropertyValue(property),
    priority: (element as HTMLElement).style.getPropertyPriority(property),
  };
}

function createRecipe(element: Element): PopupCleanupRecipe | null {
  const popupSelector = elementSelector(element);
  if (!popupSelector) return null;
  const html = document.documentElement;
  const body = document.body;
  const removeHtmlClasses = [...html.classList].filter((name) =>
    /(?:modal|dialog|popup|overlay|consent|message).*(?:open|active)|(?:open|active).*(?:modal|dialog|popup|overlay|consent|message)/iu.test(
      name,
    ),
  );
  const recipe = validatePopupCleanupRecipe({
    schemaVersion: 1,
    domain: location.hostname.toLowerCase(),
    popupSelector,
    removeHtmlClasses,
    release: {
      bodyPosition: cssDeclaration(body, 'position') === 'fixed',
      bodyOverflow: ['hidden', 'clip'].includes(cssDeclaration(body, 'overflow')),
      bodyWidth:
        cssDeclaration(body, 'position') === 'fixed' && cssDeclaration(body, 'width') !== 'auto',
      htmlOverflow: ['hidden', 'clip'].includes(cssDeclaration(html, 'overflow')),
      bodyAriaHidden: body.getAttribute('aria-hidden') === 'true',
      htmlAriaHidden: html.getAttribute('aria-hidden') === 'true',
    },
  });
  return recipe;
}

function snapshotPage(recipe: PopupCleanupRecipe): PageSnapshot {
  const body = document.body;
  const html = document.documentElement;
  const removed: PopupElementSnapshot[] = [];
  for (const element of document.querySelectorAll(recipe.popupSelector)) {
    if (!element.parentNode) continue;
    removed.push({
      element,
      parent: element.parentNode,
      nextSibling: element.nextSibling,
    });
  }
  return {
    bodyPosition: recipe.release.bodyPosition ? cssPropertySnapshot(body, 'position') : null,
    bodyOverflow: recipe.release.bodyOverflow ? cssPropertySnapshot(body, 'overflow') : null,
    bodyWidth: recipe.release.bodyWidth ? cssPropertySnapshot(body, 'width') : null,
    htmlOverflow: recipe.release.htmlOverflow ? cssPropertySnapshot(html, 'overflow') : null,
    htmlClassesPresent: recipe.removeHtmlClasses.filter((className) =>
      html.classList.contains(className),
    ),
    bodyAriaHidden: body.getAttribute('aria-hidden'),
    htmlAriaHidden: html.getAttribute('aria-hidden'),
    bodyInert: body.hasAttribute('inert'),
    htmlInert: html.hasAttribute('inert'),
    removed,
  };
}

function releasePage(recipe: PopupCleanupRecipe): void {
  const body = document.body;
  const html = document.documentElement;
  if (recipe.release.bodyPosition && body.style.getPropertyValue('position') !== 'static') {
    body.style.setProperty('position', 'static', 'important');
  }
  if (recipe.release.bodyOverflow && body.style.getPropertyValue('overflow') !== 'visible') {
    body.style.setProperty('overflow', 'visible', 'important');
  }
  if (recipe.release.bodyWidth && body.style.getPropertyValue('width') !== 'auto') {
    body.style.setProperty('width', 'auto', 'important');
  }
  if (recipe.release.htmlOverflow && html.style.getPropertyValue('overflow') !== 'auto') {
    html.style.setProperty('overflow', 'auto', 'important');
  }
  if (recipe.release.bodyAriaHidden) body.removeAttribute('aria-hidden');
  if (recipe.release.htmlAriaHidden) html.removeAttribute('aria-hidden');
  for (const className of recipe.removeHtmlClasses) html.classList.remove(className);
  if (body.hasAttribute('inert') && recipe.release.bodyAriaHidden) body.removeAttribute('inert');
  if (html.hasAttribute('inert') && recipe.release.htmlAriaHidden) html.removeAttribute('inert');
}

function verifyPageRestored(recipe: PopupCleanupRecipe): boolean {
  const body = document.body;
  const html = document.documentElement;
  if (recipe.release.bodyPosition && cssDeclaration(body, 'position') === 'fixed') return false;
  if (
    recipe.release.bodyOverflow &&
    ['hidden', 'clip'].includes(cssDeclaration(body, 'overflow'))
  ) {
    return false;
  }
  if (
    recipe.release.htmlOverflow &&
    ['hidden', 'clip'].includes(cssDeclaration(html, 'overflow'))
  ) {
    return false;
  }
  if (
    recipe.release.bodyAriaHidden &&
    (body.getAttribute('aria-hidden') === 'true' || body.hasAttribute('inert'))
  ) {
    return false;
  }
  if (
    recipe.release.htmlAriaHidden &&
    (html.getAttribute('aria-hidden') === 'true' || html.hasAttribute('inert'))
  ) {
    return false;
  }
  return true;
}

export function applyPopupRecipe(recipeInput: unknown, remember = true): PopupCleanupResult {
  const recipe = validatePopupCleanupRecipe(recipeInput);
  if (!recipe || recipe.domain !== location.hostname.toLowerCase()) {
    return { ok: false, status: 'UNSUPPORTED', message: 'No valid cleanup applies to this site.' };
  }
  if (remember) runtimeSnapshots.push({ recipe, page: snapshotPage(recipe) });
  const matched = document.querySelectorAll(recipe.popupSelector);
  if (matched.length === 0 && runtimeSnapshots.length === 0) {
    return {
      ok: false,
      status: 'NOT_DETECTED',
      message: 'No matching popup is currently present.',
    };
  }
  for (const element of matched) {
    element.remove();
  }
  releasePage(recipe);
  if (!verifyPageRestored(recipe)) {
    return {
      ok: false,
      status: 'RESTORATION_FAILED',
      message: 'Popup was removed, but page scrolling or interaction could not be restored.',
      recipe,
    };
  }
  return {
    ok: true,
    status: 'REMOVED',
    message: 'Popup cleared and page interaction restored.',
    recipe,
  };
}

export function clearSelectedPopup(candidateId: string): PopupCleanupResult {
  const element = candidates.get(candidateId);
  if (!element?.isConnected || !looksModal(element)) {
    return { ok: false, status: 'UNSUPPORTED', message: 'The popup changed. Select it again.' };
  }
  const recipe = createRecipe(element);
  if (!recipe) {
    return { ok: false, status: 'ERROR', message: 'The popup cannot be safely identified.' };
  }
  return applyPopupRecipe(recipe);
}

export function clearPostRejectionOverlays(root: ParentNode = document): PopupCleanupResult | null {
  const remaining = findPopupCandidates(root);
  for (const candidate of remaining) {
    const element = candidates.get(candidate.id);
    if (!element || isAccessGate(element)) continue;
    return clearSelectedPopup(candidate.id);
  }
  return null;
}

function restoreAttribute(element: Element, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

export function restorePopupCleanup(): PopupCleanupResult {
  if (runtimeSnapshots.length === 0) {
    return { ok: false, status: 'UNSUPPORTED', message: 'There is no popup cleanup to restore.' };
  }
  for (const { recipe, page } of runtimeSnapshots.reverse()) {
    restoreCssProperty(document.body, 'position', page.bodyPosition);
    restoreCssProperty(document.body, 'overflow', page.bodyOverflow);
    restoreCssProperty(document.body, 'width', page.bodyWidth);
    restoreCssProperty(document.documentElement, 'overflow', page.htmlOverflow);
    for (const className of recipe.removeHtmlClasses) {
      document.documentElement.classList.toggle(
        className,
        page.htmlClassesPresent.includes(className),
      );
    }
    if (recipe.release.bodyAriaHidden) {
      restoreAttribute(document.body, 'aria-hidden', page.bodyAriaHidden);
      document.body.toggleAttribute('inert', page.bodyInert);
    }
    if (recipe.release.htmlAriaHidden) {
      restoreAttribute(document.documentElement, 'aria-hidden', page.htmlAriaHidden);
      document.documentElement.toggleAttribute('inert', page.htmlInert);
    }
    for (const removed of page.removed) {
      if (removed.element.isConnected) continue;
      if (removed.nextSibling?.parentNode === removed.parent) {
        removed.parent.insertBefore(removed.element, removed.nextSibling);
      } else {
        removed.parent.appendChild(removed.element);
      }
    }
  }
  runtimeSnapshots.length = 0;
  return {
    ok: true,
    status: 'RESTORED',
    message: 'The previous popup and page state were restored.',
  };
}

export function reappliedActivePopupCleanup(): void {
  for (const snapshot of runtimeSnapshots) applyPopupRecipe(snapshot.recipe, false);
}

function restoreCssProperty(
  element: HTMLElement,
  name: string,
  snapshot: CssPropertySnapshot | null,
): void {
  if (!snapshot) return;
  if (snapshot.value === '') element.style.removeProperty(name);
  else element.style.setProperty(name, snapshot.value, snapshot.priority);
}
