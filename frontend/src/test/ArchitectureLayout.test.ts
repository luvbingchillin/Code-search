import { describe, it, expect } from 'vitest';
import {
  computeArchitectureFlowLayout,
  computeSymbolCallChainLayout,
  countLayerCrossings,
  minimizeLayerCrossings,
} from '../services/strata/architectureLayout';
import {
  computeBuildingDimensions,
  computeFittedCameraPose,
} from '../components/strata/StrataCanvas';
import type { StrataModuleEdgeDTO, StrataModuleNodeDTO } from '../types';

describe('Sugiyama Architecture Layout & Crossing Minimization', () => {
  it('reduces edge crossings via multi-pass barycenter sweeping', () => {
    // Deliberately crossed bipartite graph:
    // Top tier (T3): [a_left, b_right]
    // Bottom tier (T0): [c_connected_to_b, d_connected_to_a] -> initial lexical order crosses!
    const modules: StrataModuleNodeDTO[] = [
      { id: 'a.py', filePath: 'a.py', label: 'a.py', tier: 3, inDegree: 0, outDegree: 1 },
      { id: 'b.py', filePath: 'b.py', label: 'b.py', tier: 3, inDegree: 0, outDegree: 1 },
      { id: 'c.py', filePath: 'c.py', label: 'c.py', tier: 0, inDegree: 1, outDegree: 0 },
      { id: 'd.py', filePath: 'd.py', label: 'd.py', tier: 0, inDegree: 1, outDegree: 0 },
    ];
    const edges: StrataModuleEdgeDTO[] = [
      { id: 'a->d', source: 'a.py', target: 'd.py', weight: 4 },
      { id: 'b->c', source: 'b.py', target: 'c.py', weight: 4 },
    ];

    const initialOrder = new Map<number, string[]>([
      [3, ['a.py', 'b.py']],
      [0, ['c.py', 'd.py']],
    ]);
    expect(countLayerCrossings(initialOrder, edges)).toBe(1);

    const { orderByTier } = minimizeLayerCrossings(modules, edges, 4);
    expect(countLayerCrossings(orderByTier, edges)).toBe(0);
  });

  it('synthesizes module layout cleanly when only symbol nodes and edges are provided', () => {
    const layout = computeArchitectureFlowLayout({
      nodes: [
        { id: 'api:main', identifier: 'main', filePath: 'api.py', astNodeType: 'FunctionDef', tier: 3, startLine: 1, endLine: 20 },
        { id: 'core:run', identifier: 'run', filePath: 'core.py', astNodeType: 'FunctionDef', tier: 2, startLine: 1, endLine: 45 },
        { id: 'models:Item', identifier: 'Item', filePath: 'models.py', astNodeType: 'ClassDef', tier: 0, startLine: 1, endLine: 15 },
      ],
      edges: [
        { id: 'e1', source: 'api:main', target: 'core:run', callName: 'run' },
        { id: 'e2', source: 'core:run', target: 'models:Item', callName: 'Item' },
      ],
    });

    expect(layout.modules).toHaveLength(3);
    expect(layout.edges).toHaveLength(2);
    expect(layout.tiers.map((t) => t.tier)).toEqual([3, 2, 0]);
    for (const edge of layout.edges) {
      expect(edge.pathD).toMatch(/^M /);
      expect(edge.strokeWidth).toBeGreaterThanOrEqual(1.25);
    }
  });

  it('builds a focused 3-column symbol call-chain sub-layout with upstream callers and downstream callees', () => {
    const chain = computeSymbolCallChainLayout(
      'core:send',
      [
        { id: 'api:get', identifier: 'get', filePath: 'api.py', astNodeType: 'FunctionDef', tier: 3, startLine: 1, endLine: 10 },
        { id: 'core:send', identifier: 'Session.send', filePath: 'sessions.py', astNodeType: 'FunctionDef', tier: 2, startLine: 10, endLine: 60 },
        { id: 'net:adapter', identifier: 'HTTPAdapter.send', filePath: 'adapters.py', astNodeType: 'FunctionDef', tier: 1, startLine: 5, endLine: 35 },
      ],
      [
        { id: 'e1', source: 'api:get', target: 'core:send', callName: 'send' },
        { id: 'e2', source: 'core:send', target: 'net:adapter', callName: 'adapter.send' },
      ]
    );

    expect(chain).not.toBeNull();
    expect(chain!.focusNode.id).toBe('core:send');
    expect(chain!.callers.map((c) => c.id)).toEqual(['api:get']);
    expect(chain!.callees.map((c) => c.id)).toEqual(['net:adapter']);
    expect(chain!.edges).toHaveLength(2);
    expect(chain!.callers[0].x).toBeLessThan(chain!.focusNode.x);
    expect(chain!.focusNode.x).toBeLessThan(chain!.callees[0].x);
  });

  it('computes auto-fitted camera pose scaled to bounds and preserves honest non-distorting building dimensions', () => {
    const smallPose = computeFittedCameraPose({ minX: -10, maxX: 10, minY: 0, maxY: 60, minZ: -10, maxZ: 10 });
    const largePose = computeFittedCameraPose({ minX: -120, maxX: 120, minY: 0, maxY: 180, minZ: -120, maxZ: 120 });

    expect(largePose.radius).toBeGreaterThan(smallPose.radius);
    expect(largePose.position[2]).toBeGreaterThan(smallPose.position[2]);

    const dims1 = computeBuildingDimensions({ astNodeType: 'ClassDef', heightScale: 2.5, footprintScale: 1.4 });
    const dims2 = computeBuildingDimensions({ astNodeType: 'ClassDef', heightScale: 2.5, footprintScale: 1.4 });
    expect(dims1).toEqual(dims2);
    expect(dims1.heightScale).toBeCloseTo(2.5 * 1.75, 4);
  });
});
