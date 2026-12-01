export const REPO_SUGGESTIONS: Record<string, string[]> = {
  requests: [
    'Where is Session.send defined?',
    'How does SessionRedirectMixin handle 3xx redirects?',
    'Where is CaseInsensitiveDict defined?',
    'Show HTTPAdapter send and build_response',
  ],
  sample_codebase: [
    'Show DataProcessingService class and methods',
    'Find calculate_statistics and async generator',
    'Explain DataProcessingService transform_batch',
    'Find fetch_remote_resource with retry decorator',
  ],
};

export const DEFAULT_SUGGESTIONS: string[] = [
  'Connect psf/requests (HTTP library)',
  'Connect sample_codebase (FastAPI)',
  'What is CodeSeek AI?',
];

export function buildRepoStarterQueries(
  repoId?: string | null,
  repoName?: string | null,
  manifest?: string | null
): string[] {
  const key = repoId?.toLowerCase();
  if (key && REPO_SUGGESTIONS[key]) {
    return REPO_SUGGESTIONS[key];
  }

  if (manifest && repoName) {
    const components = manifest
      .split('\n')
      .filter((line) => line.trim().startsWith('- '))
      .map((line) => line.replace(/^-\s*([A-Za-z0-9_.]+).*/, '$1').trim())
      .filter((comp) => comp.length > 1 && !comp.includes(' '))
      .slice(0, 3);

    const dynamic = [`Give me an overview of ${repoName}`];
    for (const comp of components) {
      dynamic.push(`Explain ${comp}`);
    }
    return dynamic;
  }

  return DEFAULT_SUGGESTIONS;
}
