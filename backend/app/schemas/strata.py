"""Pydantic schemas for Dual-Mode Code Map (2D Layered Architecture Flow & 3D Strata)."""

from typing import List, Optional
from pydantic import BaseModel, ConfigDict, Field, model_validator


class StrataNode(BaseModel):
    """AST code symbol node with topological layering and SCC cycle metadata."""
    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(..., description="Unique deterministic AST chunk identifier")
    identifier: str = Field(..., description="Function, class, or method name")
    filePath: str = Field(..., description="Normalized relative file path")
    astNodeType: str = Field(..., description="AST node type classification")
    tier: int = Field(..., ge=0, le=3, description="Architectural strata tier index (0 to 3)")
    startLine: int = Field(..., ge=1, description="1-indexed starting line number")
    endLine: int = Field(..., ge=1, description="1-indexed ending line number")
    bases: List[str] = Field(default_factory=list, description="Superclass base names for ClassDef nodes")
    topoDepth: int = Field(default=0, ge=0, description="Longest-path topological depth on condensation DAG")
    sccId: Optional[int] = Field(default=None, description="Strongly connected component index")
    inCycle: bool = Field(default=False, description="True when node belongs to a multi-node circular dependency")
    moduleId: Optional[str] = Field(default=None, description="Normalized owning file/module identifier")

    @property
    def file_path(self) -> str:
        return self.filePath

    @property
    def ast_node_type(self) -> str:
        return self.astNodeType

    @property
    def start_line(self) -> int:
        return self.startLine

    @property
    def end_line(self) -> int:
        return self.endLine


class StrataEdge(BaseModel):
    """Symbol-level dependency edge (call or inheritance) with cycle & direction metadata."""
    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(..., description="Unique edge identifier")
    source: str = Field(..., description="Caller AST chunk ID")
    target: str = Field(..., description="Callee AST chunk ID")
    callName: str = Field(..., description="Invoked function or method name")
    edgeType: str = Field(default="call", description="Edge relationship kind: 'call' or 'inherits'")
    isCycleEdge: bool = Field(default=False, description="True when edge participates in an SCC circular dependency")
    direction: str = Field(
        default="downward",
        description="Tier flow direction: 'downward' (healthy), 'lateral' (same tier), or 'upward' (back-edge)",
    )

    @property
    def call_name(self) -> str:
        return self.callName


class StrataModuleNode(BaseModel):
    """File/Module-level architectural node aggregated from its AST symbols."""
    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(..., description="Normalized relative file path used as canonical module ID")
    filePath: str = Field(..., description="Normalized relative file path")
    label: str = Field(..., description="Concise module display name (e.g. sessions.py)")
    directory: str = Field(default="", description="Parent directory path for visual grouping")
    tier: int = Field(..., ge=0, le=3, description="Quantized topological tier (0 to 3)")
    topoDepth: int = Field(default=0, ge=0, description="Exact longest-path depth on module condensation DAG")
    sccId: int = Field(default=-1, description="Module SCC index from Tarjan's algorithm")
    inCycle: bool = Field(default=False, description="True when module participates in a circular dependency")
    symbolCount: int = Field(default=0, ge=0, description="Total AST symbols defined in this module")
    classCount: int = Field(default=0, ge=0, description="Number of ClassDef symbols in this module")
    functionCount: int = Field(default=0, ge=0, description="Number of Function/Method symbols in this module")
    loc: int = Field(default=1, ge=1, description="Approximate total lines of code across symbols in module")
    inDegree: int = Field(default=0, ge=0, description="Number of incoming dependent modules")
    outDegree: int = Field(default=0, ge=0, description="Number of outgoing module dependencies")
    symbolIds: List[str] = Field(default_factory=list, description="Ordered AST chunk IDs belonging to this module")
    topSymbols: List[str] = Field(default_factory=list, description="Top symbol identifiers for card preview")


class StrataModuleEdge(BaseModel):
    """Weighted module-to-module dependency edge aggregating calls, imports, and inheritance."""
    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(..., description="Canonical module edge identifier (source->target)")
    source: str = Field(..., description="Caller module ID (filePath)")
    target: str = Field(..., description="Callee module ID (filePath)")
    weight: int = Field(default=1, ge=1, description="Aggregated dependency weight")
    callCount: int = Field(default=0, ge=0, description="Number of cross-module call edges")
    importCount: int = Field(default=0, ge=0, description="Number of resolved import statements")
    inheritsCount: int = Field(default=0, ge=0, description="Number of cross-module class inheritance links")
    isCycleEdge: bool = Field(default=False, description="True when source and target share a multi-module SCC")
    direction: str = Field(
        default="downward",
        description="Tier flow direction: 'downward', 'lateral', or 'upward'",
    )
    sampleCalls: List[str] = Field(default_factory=list, description="Up to 5 representative call/import names")


class StrataCycleInfo(BaseModel):
    """Detected Strongly Connected Component (circular dependency cycle) among modules."""
    model_config = ConfigDict(populate_by_name=True)

    sccId: int = Field(..., description="Tarjan SCC identifier")
    members: List[str] = Field(default_factory=list, description="Module IDs participating in this circular cycle")
    edgeCount: int = Field(default=0, ge=0, description="Number of directed edges inside this cycle")


class StrataTierInfo(BaseModel):
    """Metadata defining an architectural stratum tier."""
    model_config = ConfigDict(populate_by_name=True)

    tier: int = Field(..., ge=0, le=3, description="Tier index (0 to 3)")
    name: str = Field(..., description="Display name of architectural stratum")
    description: str = Field(..., description="Summary of components residing in this stratum")
    color: Optional[str] = Field(default=None, description="Hex color token for visual styling")
    node_count: int = Field(default=0, description="Count of symbol nodes in this tier")
    nodeCount: int = Field(default=0, description="CamelCase alias for frontend compatibility")
    moduleCount: int = Field(default=0, description="Count of module nodes in this tier")

    @model_validator(mode="after")
    def sync_node_counts(self) -> "StrataTierInfo":
        if self.nodeCount == 0 and self.node_count != 0:
            self.nodeCount = self.node_count
        elif self.node_count == 0 and self.nodeCount != 0:
            self.node_count = self.nodeCount
        return self


class StrataGraphResponse(BaseModel):
    """Response payload for GET /api/v1/repos/{repo_id}/strata-graph."""
    model_config = ConfigDict(populate_by_name=True)

    repo_id: str = Field(..., description="Repository identifier")
    repoId: Optional[str] = Field(default=None, description="CamelCase alias for frontend compatibility")
    nodes: List[StrataNode] = Field(default_factory=list, description="List of AST symbol nodes with tier assignment")
    edges: List[StrataEdge] = Field(default_factory=list, description="List of symbol-level dependency edges")
    tiers: List[StrataTierInfo] = Field(default_factory=list, description="Architectural tier metadata definitions")
    total_nodes: int = Field(default=0, description="Total number of symbol nodes")
    totalNodes: int = Field(default=0, description="CamelCase alias for frontend compatibility")
    total_edges: int = Field(default=0, description="Total number of symbol edges")
    totalEdges: int = Field(default=0, description="CamelCase alias for frontend compatibility")
    modules: List[StrataModuleNode] = Field(default_factory=list, description="Aggregated file/module nodes")
    moduleEdges: List[StrataModuleEdge] = Field(default_factory=list, description="Aggregated module dependency edges")
    cycles: List[StrataCycleInfo] = Field(default_factory=list, description="Detected circular module SCCs")
    layeringMethod: str = Field(
        default="topological_scc",
        description="Layering algorithm identifier ('topological_scc')",
    )

    @model_validator(mode="after")
    def sync_aliases(self) -> "StrataGraphResponse":
        if not self.repoId:
            self.repoId = self.repo_id
        if self.totalNodes == 0 and self.total_nodes != 0:
            self.totalNodes = self.total_nodes
        elif self.total_nodes == 0 and self.totalNodes != 0:
            self.total_nodes = self.totalNodes
        if self.totalEdges == 0 and self.total_edges != 0:
            self.totalEdges = self.total_edges
        elif self.total_edges == 0 and self.totalEdges != 0:
            self.total_edges = self.totalEdges
        return self
