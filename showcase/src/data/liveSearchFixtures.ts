export type ShowcaseSearchMode = 'hybrid' | 'exact' | 'regex';

export interface LiveSearchRecord {
  id: string;
  strataNodeId: string;
  repo: 'psf/requests' | 'encode/httpx' | 'gin-gonic/gin' | 'codeseek/frontend';
  filePath: string;
  lang: 'py' | 'go' | 'ts';
  kind: 'class' | 'method' | 'fn';
  symbol: string;
  startLine: number;
  endLine: number;
  summary: string;
  lines: Array<{ line: number; text: string }>;
  keywords: string[];
}

export const LIVE_SEARCH_CORPUS: LiveSearchRecord[] = [
  {
    id: 'req-session-send',
    strataNodeId: 'session-send',
    repo: 'psf/requests',
    filePath: 'src/requests/sessions.py',
    lang: 'py',
    kind: 'method',
    symbol: 'Session.send',
    startLine: 681,
    endLine: 726,
    summary: 'Dispatches PreparedRequest via mounted HTTPAdapter, attaches elapsed timing, and resolves 3xx redirects.',
    lines: [
      { line: 681, text: 'def send(self, request, **kwargs):' },
      { line: 699, text: '    adapter = self.get_adapter(url=request.url)' },
      { line: 703, text: '    r = adapter.send(request, **kwargs)' },
      { line: 718, text: '    gen = self.resolve_redirects(r, request, **kwargs)' },
    ],
    keywords: ['session', 'send', 'adapter', 'redirect', 'http', 'request', 'dispatch'],
  },
  {
    id: 'req-http-adapter',
    strataNodeId: 'http-adapter',
    repo: 'psf/requests',
    filePath: 'src/requests/adapters.py',
    lang: 'py',
    kind: 'class',
    symbol: 'HTTPAdapter',
    startLine: 118,
    endLine: 215,
    summary: 'urllib3 connection pool adapter managing pool_connections, max_retries, TLS certs, and proxy routing.',
    lines: [
      { line: 118, text: 'class HTTPAdapter(BaseAdapter):' },
      { line: 141, text: '    def __init__(self, pool_connections=10, max_retries=0):' },
      { line: 148, text: '        self.max_retries = Retry(0, read=False)' },
      { line: 472, text: '    def send(self, request, stream=False, timeout=None):' },
    ],
    keywords: ['httpadapter', 'retry', 'retries', 'pool', 'urllib3', 'tls', 'proxy', 'send'],
  },
  {
    id: 'httpx-async-send',
    strataNodeId: 'async-send',
    repo: 'encode/httpx',
    filePath: 'httpx/_client.py',
    lang: 'py',
    kind: 'method',
    symbol: 'AsyncClient.send',
    startLine: 1588,
    endLine: 1642,
    summary: 'Async HTTP/2 transport pipeline with auth flow negotiation, cookie persistence, and redirect handling.',
    lines: [
      { line: 1588, text: 'async def send(self, request: Request, *, auth=USE_CLIENT_DEFAULT):' },
      { line: 1609, text: '    response = await self._send_handling_auth(request, auth=auth)' },
      { line: 1618, text: '    response = await self._send_handling_redirects(request, follow_redirects=True)' },
    ],
    keywords: ['async', 'asyncclient', 'send', 'redirect', 'auth', 'cookies', 'http2', 'httpx'],
  },
  {
    id: 'httpx-transport',
    strataNodeId: 'http-transport',
    repo: 'encode/httpx',
    filePath: 'httpx/_transports/default.py',
    lang: 'py',
    kind: 'class',
    symbol: 'HTTPTransport',
    startLine: 135,
    endLine: 248,
    summary: 'Synchronous connection pool transport backed by httpcore with configurable retries and TLS context.',
    lines: [
      { line: 135, text: 'class HTTPTransport(BaseTransport):' },
      { line: 149, text: '    def __init__(self, verify=True, http2=False, retries=0):' },
      { line: 230, text: '    def handle_request(self, request: Request) -> Response:' },
    ],
    keywords: ['transport', 'httptransport', 'retry', 'retries', 'pool', 'http2', 'tls'],
  },
  {
    id: 'gin-serve-http',
    strataNodeId: 'gin-serve-http',
    repo: 'gin-gonic/gin',
    filePath: 'gin.go',
    lang: 'go',
    kind: 'method',
    symbol: 'Engine.ServeHTTP',
    startLine: 685,
    endLine: 704,
    summary: 'Entrypoint conforming to net/http.Handler; leases a pooled Context and dispatches through radix-tree routes.',
    lines: [
      { line: 685, text: 'func (engine *Engine) ServeHTTP(w http.ResponseWriter, req *http.Request) {' },
      { line: 686, text: '    c := engine.pool.Get().(*Context)' },
      { line: 691, text: '    engine.handleHTTPRequest(c)' },
      { line: 693, text: '    engine.pool.Put(c)' },
    ],
    keywords: ['engine', 'servehttp', 'router', 'handler', 'pool', 'context', 'http', 'gin', 'go'],
  },
  {
    id: 'gin-router-group',
    strataNodeId: 'gin-router-group',
    repo: 'gin-gonic/gin',
    filePath: 'routergroup.go',
    lang: 'go',
    kind: 'class',
    symbol: 'RouterGroup',
    startLine: 44,
    endLine: 95,
    summary: 'Composable route prefix & middleware chain builder attaching handlers onto the Engine radix tree.',
    lines: [
      { line: 44, text: 'type RouterGroup struct {' },
      { line: 45, text: '    Handlers HandlersChain' },
      { line: 54, text: 'func (group *RouterGroup) Use(middleware ...HandlerFunc) IRoutes {' },
    ],
    keywords: ['routergroup', 'middleware', 'router', 'handlers', 'group', 'gin', 'go'],
  },
  {
    id: 'ts-workflow-runner',
    strataNodeId: 'session-send',
    repo: 'codeseek/frontend',
    filePath: 'src/services/nemoRuntimeBridge.ts',
    lang: 'ts',
    kind: 'fn',
    symbol: 'executeCodeRetrievalWorkflowStream',
    startLine: 492,
    endLine: 558,
    summary: 'Streams precompiled NemoIR retrieval stages with local-only policy checks and self-correcting citation grounding.',
    lines: [
      { line: 492, text: 'export async function* executeCodeRetrievalWorkflowStream(' },
      { line: 495, text: '  params: CodeRetrievalWorkflowRunParams,' },
      { line: 518, text: '): AsyncGenerator<WorkflowEvent> {' },
    ],
    keywords: ['typescript', 'ts', 'workflow', 'nemoir', 'stream', 'grounding', 'policy', 'retrieval'],
  },
];

export interface LiveSearchHit {
  record: LiveSearchRecord;
  score: number;
  matchedTerms: string[];
}

export function runLocalShowcaseSearch(
  rawQuery: string,
  mode: ShowcaseSearchMode
): { hits: LiveSearchHit[]; elapsedMs: number; regexError?: string } {
  const start = typeof performance !== 'undefined' ? performance.now() : 0;
  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);

  let repoFilter: string | null = null;
  let pathFilter: string | null = null;
  let excludePath: string | null = null;
  let langFilter: string | null = null;
  let typeFilter: string | null = null;
  const freeTerms: string[] = [];

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (lower.startsWith('repo:')) repoFilter = lower.slice(5);
    else if (lower.startsWith('path:')) pathFilter = lower.slice(5);
    else if (lower.startsWith('-path:')) excludePath = lower.slice(6);
    else if (lower.startsWith('lang:')) langFilter = lower.slice(5);
    else if (lower.startsWith('type:')) typeFilter = lower.slice(5);
    else freeTerms.push(tok);
  }

  const termStr = freeTerms.join(' ').replace(/^["/]|["/]$/g, '').trim();
  let regex: RegExp | null = null;
  if (mode === 'regex' && termStr) {
    try {
      regex = new RegExp(termStr, 'i');
    } catch {
      return { hits: [], elapsedMs: 0.4, regexError: 'Invalid regular expression' };
    }
  }

  const hits: LiveSearchHit[] = [];
  for (const rec of LIVE_SEARCH_CORPUS) {
    if (repoFilter && !rec.repo.toLowerCase().includes(repoFilter)) continue;
    if (pathFilter && !rec.filePath.toLowerCase().includes(pathFilter)) continue;
    if (excludePath && rec.filePath.toLowerCase().includes(excludePath)) continue;
    if (langFilter && rec.lang !== langFilter) continue;
    if (typeFilter && !rec.kind.startsWith(typeFilter)) continue;

    if (!termStr) {
      hits.push({ record: rec, score: 1, matchedTerms: [] });
      continue;
    }

    const haystack = [
      rec.symbol,
      rec.filePath,
      rec.summary,
      ...rec.lines.map((l) => l.text),
      ...rec.keywords,
    ]
      .join('\n')
      .toLowerCase();

    if (mode === 'regex' && regex) {
      const codeText = `${rec.symbol}\n${rec.lines.map((l) => l.text).join('\n')}`;
      if (regex.test(codeText)) {
        hits.push({ record: rec, score: 10, matchedTerms: [termStr] });
      }
    } else if (mode === 'exact') {
      const lowerTerm = termStr.toLowerCase();
      const exactText = `${rec.symbol}\n${rec.lines.map((l) => l.text).join('\n')}`.toLowerCase();
      if (exactText.includes(lowerTerm)) {
        hits.push({ record: rec, score: 10, matchedTerms: [termStr] });
      }
    } else {
      const words = termStr
        .toLowerCase()
        .split(/[^a-z0-9_.]+/)
        .filter(Boolean);
      let score = 0;
      const matched: string[] = [];
      for (const w of words) {
        if (rec.symbol.toLowerCase().includes(w)) {
          score += 5;
          matched.push(w);
        } else if (rec.filePath.toLowerCase().includes(w)) {
          score += 3;
          matched.push(w);
        } else if (haystack.includes(w)) {
          score += 2;
          matched.push(w);
        }
      }
      if (score > 0) {
        hits.push({ record: rec, score, matchedTerms: matched });
      }
    }
  }

  hits.sort((a, b) => b.score - a.score);
  const rawElapsed = typeof performance !== 'undefined' ? performance.now() - start : 1.2;
  const elapsedMs = Math.max(0.8, Math.round(rawElapsed * 10) / 10);
  return { hits, elapsedMs };
}
