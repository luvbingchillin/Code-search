import { InputQueryMode } from '../types';
import { detectConversationalIntent, detectOverviewIntent } from './intentDetection';

export type ParsedCommand =
  | { kind: 'search'; query: string; explicitPrefix: boolean }
  | { kind: 'overview'; explicitPrefix: boolean }
  | { kind: 'status' }
  | { kind: 'help' }
  | { kind: 'about' }
  | { kind: 'greeting' }
  | { kind: 'connect'; targetRepoId: 'requests' | 'sample_codebase'; targetRepoLabel: string }
  | { kind: 'empty_argument'; command: '/search' }
  | { kind: 'unknown_command'; command: string };

export const VALID_SLASH_COMMANDS = [
  '/search <query>',
  '/overview',
  '/status',
  '/help',
] as const;

/**
 * Deterministically parses user input into an explicit codebase research command.
 *
 * - Leading `/` commands are strictly validated (aliases `/ask`, `/reposearch` -> `/search`;
 *   `/repo` -> `/status`; `/about` -> `about`). Unknown `/...` commands are explicitly rejected
 *   instead of falling through to vector search.
 */
function isSlashRegexLiteral(trimmed: string): boolean {
  if (trimmed.length < 3 || !trimmed.startsWith('/') || !trimmed.endsWith('/')) {
    return false;
  }
  return !/^\/(search|ask|reposearch|overview|status|repo|help|about)(\s|$)/i.test(
    trimmed
  );
}

export function parseCommandInput(
  rawInput: string,
  _defaultMode: InputQueryMode = 'search'
): ParsedCommand {
  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();

  if (trimmed.startsWith('/') && !isSlashRegexLiteral(trimmed)) {
    const spaceIdx = trimmed.search(/\s/);
    const cmdToken = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
    const arg = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx).trim();

    switch (cmdToken) {
      case '/help':
        return { kind: 'help' };
      case '/about':
        return { kind: 'about' };
      case '/status':
      case '/repo':
        return { kind: 'status' };
      case '/overview':
        return { kind: 'overview', explicitPrefix: true };
      case '/search':
      case '/ask':
      case '/reposearch':
        if (!arg) {
          return { kind: 'empty_argument', command: '/search' };
        }
        if (detectOverviewIntent(arg)) {
          return { kind: 'overview', explicitPrefix: true };
        }
        return { kind: 'search', query: arg, explicitPrefix: true };
      default:
        return { kind: 'unknown_command', command: cmdToken };
    }
  }

  // Unprefixed chip / programmatic hook compatibility when called directly without ChatInput
  if (lower === 'help') {
    return { kind: 'help' };
  }
  if (
    lower === 'status' ||
    /^(what\s+repo(\s+am\s+i\s+in)?|which\s+repo|current\s+repo|repo\s+info|info)$/i.test(lower)
  ) {
    return { kind: 'status' };
  }
  if (
    lower.startsWith('connect psf/requests') ||
    lower.startsWith('connect sample_codebase') ||
    lower === 'connect repo' ||
    /^(connect|open)\s+(psf\/requests|requests|sample_codebase|sample)$/i.test(lower)
  ) {
    const isSample = lower.includes('sample');
    return {
      kind: 'connect',
      targetRepoId: isSample ? 'sample_codebase' : 'requests',
      targetRepoLabel: isSample ? 'sample_codebase' : 'psf/requests',
    };
  }

  const conversational = detectConversationalIntent(trimmed);
  if (conversational === 'about') {
    return { kind: 'about' };
  }
  if (conversational === 'greeting') {
    return { kind: 'greeting' };
  }

  if (detectOverviewIntent(lower)) {
    return { kind: 'overview', explicitPrefix: false };
  }

  return { kind: 'search', query: trimmed, explicitPrefix: false };
}

/**
 * Formats an explicit command string from the input box + active pill mode so every UI
 * submission carries a deterministic leading `/` command.
 */
export function formatCommandSubmission(rawInput: string, _activeMode: InputQueryMode = 'search'): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !isSlashRegexLiteral(trimmed)) {
    return trimmed;
  }
  return `/search ${trimmed}`;
}
