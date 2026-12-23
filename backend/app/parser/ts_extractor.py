"""TypeScript & JavaScript AST Extractor using Tree-sitter.

Extracts structurally complete AST code chunks (functions, async functions, arrow
functions, React components, classes, methods, interfaces, types, enums) with
JSDoc comments, parameters, decorators, ES imports, call references, and JSX
component invocations so TS/JS repositories match Python's AST & Code Map parity.
"""

import logging
import os
import re
from pathlib import Path
from typing import List, Optional, Set, Tuple

import tree_sitter

from app.models.chunk import AstCodeChunk, AstNodeType

logger = logging.getLogger(__name__)

try:
    import tree_sitter_typescript as _ts_mod
    import tree_sitter_javascript as _js_mod

    TS_LANGUAGE = tree_sitter.Language(_ts_mod.language_typescript())
    TSX_LANGUAGE = tree_sitter.Language(_ts_mod.language_tsx())
    JS_LANGUAGE = tree_sitter.Language(_js_mod.language())
    TS_GRAMMARS_AVAILABLE = True
except Exception as exc:  # pragma: no cover - optional runtime safeguard
    logger.warning("Tree-sitter TS/JS grammars unavailable, falling back to generic scanner: %s", exc)
    TS_LANGUAGE = None
    TSX_LANGUAGE = None
    JS_LANGUAGE = None
    TS_GRAMMARS_AVAILABLE = False

TS_JS_EXTENSIONS: Set[str] = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"}

_COMPONENT_WRAPPERS = frozenset({
    "memo",
    "forwardRef",
    "observer",
    "lazy",
    "React.memo",
    "React.forwardRef",
    "React.lazy",
})


def _clean_jsdoc(raw_comment: str) -> Optional[str]:
    """Strip /* ... */ or /** ... */ framing and leading asterisks from JSDoc comments."""
    if not raw_comment:
        return None
    text = raw_comment.strip()
    if text.startswith("/**") and text.endswith("*/"):
        text = text[3:-2]
    elif text.startswith("/*") and text.endswith("*/"):
        text = text[2:-2]
    elif text.startswith("//"):
        text = "\n".join(line.lstrip("/ ").rstrip() for line in text.splitlines())
        return text.strip() or None
    else:
        return None

    cleaned_lines: List[str] = []
    for line in text.splitlines():
        cleaned = re.sub(r"^\s*\*\s?", "", line).rstrip()
        cleaned_lines.append(cleaned)
    result = "\n".join(cleaned_lines).strip()
    return result or None


def _first_summary_line(docstring: Optional[str], fallback: str) -> str:
    if docstring:
        for line in docstring.splitlines():
            stripped = line.strip()
            if stripped and not stripped.startswith("@"):
                return stripped[:180]
    return fallback


class TypeScriptAstExtractor:
    """Extracts structurally complete AstCodeChunk objects from TS, TSX, JS, and JSX files."""

    def __init__(self) -> None:
        self._ts_parser = tree_sitter.Parser(TS_LANGUAGE) if TS_LANGUAGE else None
        self._tsx_parser = tree_sitter.Parser(TSX_LANGUAGE) if TSX_LANGUAGE else None
        self._js_parser = tree_sitter.Parser(JS_LANGUAGE) if JS_LANGUAGE else None

    @property
    def is_available(self) -> bool:
        return bool(self._ts_parser and self._tsx_parser and self._js_parser)

    def _select_parser_and_language(self, file_path: str) -> Tuple[Optional[tree_sitter.Parser], str]:
        ext = Path(file_path).suffix.lower()
        if ext == ".tsx":
            return self._tsx_parser, "typescript"
        if ext == ".ts":
            return self._ts_parser, "typescript"
        return self._js_parser, "javascript"

    def parse_file(
        self,
        file_path: str,
        repo_root: str = "",
    ) -> List[AstCodeChunk]:
        """Parse a TS/TSX/JS/JSX file from disk into AstCodeChunk definitions."""
        with open(file_path, "rb") as f:
            source_bytes = f.read()

        if repo_root:
            rel_path = os.path.relpath(file_path, repo_root).replace("\\", "/")
        else:
            rel_path = os.path.normpath(file_path).replace("\\", "/")

        file_name = os.path.basename(file_path)
        return self.extract_chunks(source_bytes, file_path=rel_path, file_name=file_name)

    def parse_source(
        self,
        source_code: str,
        file_path: str = "snippet.ts",
        file_name: Optional[str] = None,
    ) -> List[AstCodeChunk]:
        """Parse TypeScript/JavaScript source code provided as a string."""
        source_bytes = source_code.encode("utf-8")
        norm_path = file_path.replace("\\", "/")
        actual_name = file_name or os.path.basename(norm_path) or "snippet.ts"
        return self.extract_chunks(source_bytes, file_path=norm_path, file_name=actual_name)

    def extract_chunks(
        self,
        source_bytes: bytes,
        file_path: str,
        file_name: str,
    ) -> List[AstCodeChunk]:
        """Extract all structural AST chunks from TS/JS source bytes."""
        parser, language = self._select_parser_and_language(file_path)
        if parser is None:
            return []

        tree = parser.parse(source_bytes)
        source_text = source_bytes.decode("utf-8", errors="replace")
        source_lines = source_text.splitlines()
        file_imports = self._extract_imports(tree.root_node)

        chunks: List[AstCodeChunk] = []
        self._traverse_top_level(
            root=tree.root_node,
            source_lines=source_lines,
            file_path=file_path,
            file_name=file_name,
            language=language,
            file_imports=file_imports,
            chunks=chunks,
        )
        return chunks

    def _get_preceding_jsdoc(self, node: tree_sitter.Node) -> Optional[str]:
        """Look immediately before a statement or export node for a JSDoc comment."""
        prev = node.prev_named_sibling
        if prev is not None and prev.type == "comment":
            # Only attach if comment sits directly above (max 1 blank line gap)
            if node.start_point[0] - prev.end_point[0] <= 2:
                return _clean_jsdoc(prev.text.decode("utf-8", errors="replace"))
        return None

    def _slice_lines(
        self,
        node: tree_sitter.Node,
        source_lines: List[str],
    ) -> Tuple[int, int, str]:
        start_row = node.start_point[0]
        end_row = node.end_point[0]
        if node.end_point[1] == 0 and end_row > start_row:
            end_row -= 1
        start_line = start_row + 1
        end_line = end_row + 1
        code_text = "\n".join(source_lines[start_row : end_row + 1])
        return start_line, end_line, code_text

    def _traverse_top_level(
        self,
        root: tree_sitter.Node,
        source_lines: List[str],
        file_path: str,
        file_name: str,
        language: str,
        file_imports: List[str],
        chunks: List[AstCodeChunk],
    ) -> None:
        for child in root.named_children:
            self._handle_statement(
                stmt=child,
                outer_node=child,
                source_lines=source_lines,
                file_path=file_path,
                file_name=file_name,
                language=language,
                file_imports=file_imports,
                chunks=chunks,
                parent_scope=[],
            )

    def _handle_statement(
        self,
        stmt: tree_sitter.Node,
        outer_node: tree_sitter.Node,
        source_lines: List[str],
        file_path: str,
        file_name: str,
        language: str,
        file_imports: List[str],
        chunks: List[AstCodeChunk],
        parent_scope: List[str],
    ) -> None:
        if stmt.type == "export_statement":
            decl = stmt.child_by_field_name("declaration")
            if decl is not None:
                self._handle_statement(
                    stmt=decl,
                    outer_node=stmt,
                    source_lines=source_lines,
                    file_path=file_path,
                    file_name=file_name,
                    language=language,
                    file_imports=file_imports,
                    chunks=chunks,
                    parent_scope=parent_scope,
                )
                return
            # Handle `export default class ...` / `export default function ...` / `export default () => ...`
            val_node = stmt.child_by_field_name("value")
            if val_node is not None:
                if val_node.type == "class":
                    default_cls = self._node_field_text(val_node, "name") or Path(file_path).stem or "default"
                    self._process_class_node(
                        cls_node=val_node,
                        outer_node=stmt,
                        source_lines=source_lines,
                        file_path=file_path,
                        file_name=file_name,
                        language=language,
                        file_imports=file_imports,
                        chunks=chunks,
                        parent_scope=parent_scope,
                        name_override=default_cls,
                    )
                    return
                fn_inner = self._unwrap_function_expr(val_node)
                if fn_inner is not None:
                    default_name = self._node_field_text(fn_inner, "name") or Path(file_path).stem or "default"
                    self._process_function_node(
                        fn_node=fn_inner,
                        outer_node=stmt,
                        name=default_name,
                        source_lines=source_lines,
                        file_path=file_path,
                        file_name=file_name,
                        language=language,
                        file_imports=file_imports,
                        chunks=chunks,
                        parent_scope=parent_scope,
                    )
                    return

            for sub in stmt.named_children:
                if sub.type in (
                    "function_declaration",
                    "generator_function_declaration",
                    "class_declaration",
                    "abstract_class_declaration",
                    "interface_declaration",
                    "type_alias_declaration",
                    "enum_declaration",
                    "lexical_declaration",
                    "variable_declaration",
                ):
                    self._handle_statement(
                        stmt=sub,
                        outer_node=stmt,
                        source_lines=source_lines,
                        file_path=file_path,
                        file_name=file_name,
                        language=language,
                        file_imports=file_imports,
                        chunks=chunks,
                        parent_scope=parent_scope,
                    )
                    return
                fn_sub = self._unwrap_function_expr(sub)
                if fn_sub is not None:
                    default_name = self._node_field_text(fn_sub, "name") or Path(file_path).stem or "default"
                    self._process_function_node(
                        fn_node=fn_sub,
                        outer_node=stmt,
                        name=default_name,
                        source_lines=source_lines,
                        file_path=file_path,
                        file_name=file_name,
                        language=language,
                        file_imports=file_imports,
                        chunks=chunks,
                        parent_scope=parent_scope,
                    )
                    return
            return

        if stmt.type in ("function_declaration", "generator_function_declaration"):
            fn_name = self._node_field_text(stmt, "name")
            if not fn_name and outer_node.type == "export_statement":
                fn_name = Path(file_path).stem or "default"
            self._process_function_node(
                fn_node=stmt,
                outer_node=outer_node,
                name=fn_name,
                source_lines=source_lines,
                file_path=file_path,
                file_name=file_name,
                language=language,
                file_imports=file_imports,
                chunks=chunks,
                parent_scope=parent_scope,
            )
            return

        if stmt.type in ("class_declaration", "abstract_class_declaration"):
            self._process_class_node(
                cls_node=stmt,
                outer_node=outer_node,
                source_lines=source_lines,
                file_path=file_path,
                file_name=file_name,
                language=language,
                file_imports=file_imports,
                chunks=chunks,
                parent_scope=parent_scope,
            )
            return

        if stmt.type in ("interface_declaration", "type_alias_declaration", "enum_declaration"):
            self._process_type_like_node(
                type_node=stmt,
                outer_node=outer_node,
                source_lines=source_lines,
                file_path=file_path,
                file_name=file_name,
                language=language,
                file_imports=file_imports,
                chunks=chunks,
                parent_scope=parent_scope,
            )
            return

        if stmt.type in ("lexical_declaration", "variable_declaration"):
            self._process_variable_declaration(
                decl_node=stmt,
                outer_node=outer_node,
                source_lines=source_lines,
                file_path=file_path,
                file_name=file_name,
                language=language,
                file_imports=file_imports,
                chunks=chunks,
                parent_scope=parent_scope,
            )
            return

    def _node_field_text(self, node: tree_sitter.Node, field: str) -> Optional[str]:
        child = node.child_by_field_name(field)
        if child is None:
            return None
        return child.text.decode("utf-8", errors="replace").strip()

    def _is_async_node(self, node: tree_sitter.Node) -> bool:
        for child in node.children:
            if child.type == "async" or (
                not child.is_named and child.text == b"async"
            ):
                return True
        return False

    def _extract_parameters(self, fn_node: tree_sitter.Node) -> List[str]:
        params_node = fn_node.child_by_field_name("parameters")
        if params_node is None:
            # Single unparenthesized arrow parameter: `x => x + 1`
            single = fn_node.child_by_field_name("parameter")
            if single is not None:
                return [single.text.decode("utf-8", errors="replace").strip()]
            return []

        params: List[str] = []
        for child in params_node.named_children:
            if child.type == "comment":
                continue
            text = child.text.decode("utf-8", errors="replace").strip()
            if text:
                # Keep compact single-line parameter signature
                params.append(re.sub(r"\s+", " ", text)[:80])
        return params

    def _extract_decorators(self, node: tree_sitter.Node, outer_node: tree_sitter.Node) -> List[str]:
        decorators: List[str] = []
        for target in (outer_node, node):
            for child in target.children:
                if child.type == "decorator":
                    decorators.append(child.text.decode("utf-8", errors="replace").strip())
        return list(dict.fromkeys(decorators))

    def _extract_class_bases(self, cls_node: tree_sitter.Node) -> List[str]:
        bases: List[str] = []
        for child in cls_node.named_children:
            if child.type in ("class_heritage", "extends_clause", "implements_clause", "extends_type_clause"):
                for sub in child.named_children:
                    if sub.type in ("extends_clause", "implements_clause"):
                        for expr in sub.named_children:
                            txt = expr.text.decode("utf-8", errors="replace").strip().split("<")[0]
                            if txt:
                                bases.append(txt)
                    else:
                        txt = sub.text.decode("utf-8", errors="replace").strip().split("<")[0]
                        if txt:
                            bases.append(txt)
        return list(dict.fromkeys(bases))

    def _extract_calls(
        self,
        body_node: Optional[tree_sitter.Node],
        skip_nested_methods: bool = False,
        own_name: Optional[str] = None,
    ) -> List[str]:
        if body_node is None:
            return []

        calls: List[str] = []
        own_leaf = own_name.split(".")[-1] if own_name else None

        def _walk(n: tree_sitter.Node) -> None:
            if skip_nested_methods and n is not body_node and n.type in (
                "method_definition",
                "class_declaration",
                "abstract_class_declaration",
            ):
                return

            if n.type == "call_expression":
                fn_node = n.child_by_field_name("function")
                if fn_node is not None:
                    raw = fn_node.text.decode("utf-8", errors="replace").strip()
                    # Strip generic type args and collapse chained newlines
                    cleaned = re.sub(r"\s+", "", raw).split("<")[0]
                    if cleaned.startswith("this."):
                        cleaned = cleaned[5:]
                    if cleaned and len(cleaned) <= 64 and cleaned != own_leaf:
                        calls.append(cleaned)
            elif n.type == "new_expression":
                ctor = n.child_by_field_name("constructor")
                if ctor is not None:
                    raw = ctor.text.decode("utf-8", errors="replace").strip().split("<")[0]
                    if raw and len(raw) <= 64 and raw != own_leaf:
                        calls.append(raw)
            elif n.type in ("jsx_opening_element", "jsx_self_closing_element"):
                name_node = n.child_by_field_name("name")
                if name_node is not None:
                    tag = name_node.text.decode("utf-8", errors="replace").strip()
                    # Only treat capitalized React components (not HTML tags like div/span) as component calls
                    if tag and tag[0].isupper() and tag != own_leaf:
                        calls.append(tag)

            for child in n.children:
                _walk(child)

        _walk(body_node)
        return list(dict.fromkeys(calls))

    def _extract_imports(self, root_node: tree_sitter.Node) -> List[str]:
        imports: List[str] = []
        for child in root_node.named_children:
            if child.type in ("import_statement", "export_statement"):
                src = child.child_by_field_name("source")
                if src is not None:
                    raw = src.text.decode("utf-8", errors="replace").strip().strip("\"'")
                    if raw:
                        imports.append(raw)
            elif child.type in ("lexical_declaration", "variable_declaration", "expression_statement"):
                # Catch CommonJS `const foo = require('./bar')`
                txt = child.text.decode("utf-8", errors="replace")
                for m in re.finditer(r"""require\(\s*["']([^"']+)["']\s*\)""", txt):
                    imports.append(m.group(1))
        return list(dict.fromkeys(imports))

    def _process_function_node(
        self,
        fn_node: tree_sitter.Node,
        outer_node: tree_sitter.Node,
        name: Optional[str],
        source_lines: List[str],
        file_path: str,
        file_name: str,
        language: str,
        file_imports: List[str],
        chunks: List[AstCodeChunk],
        parent_scope: List[str],
    ) -> None:
        if not name:
            return
        is_async = self._is_async_node(fn_node)
        ast_type: AstNodeType = "AsyncFunctionDef" if is_async else "FunctionDef"
        qualified_name = ".".join(parent_scope + [name])
        start_line, end_line, code_text = self._slice_lines(outer_node, source_lines)
        params = self._extract_parameters(fn_node)
        docstring = self._get_preceding_jsdoc(outer_node)
        decorators = self._extract_decorators(fn_node, outer_node)
        body_node = fn_node.child_by_field_name("body")
        calls = self._extract_calls(body_node, skip_nested_methods=False, own_name=qualified_name)
        summary = _first_summary_line(docstring, f"{ast_type} {qualified_name}")

        chunks.append(
            AstCodeChunk(
                id=f"{file_path}:{qualified_name}:{start_line}",
                filePath=file_path,
                fileName=file_name,
                astNodeType=ast_type,
                identifier=qualified_name,
                startLine=start_line,
                endLine=end_line,
                code=code_text,
                relevanceScore=0.0,
                docstring=docstring,
                parameters=params,
                decorators=decorators,
                language=language,
                repoFullName="local",
                summary=summary,
                imports=file_imports,
                calls=calls,
                bases=[],
            )
        )

    def _process_class_node(
        self,
        cls_node: tree_sitter.Node,
        outer_node: tree_sitter.Node,
        source_lines: List[str],
        file_path: str,
        file_name: str,
        language: str,
        file_imports: List[str],
        chunks: List[AstCodeChunk],
        parent_scope: List[str],
        name_override: Optional[str] = None,
    ) -> None:
        name = name_override or self._node_field_text(cls_node, "name")
        if not name:
            return
        qualified_name = ".".join(parent_scope + [name])
        start_line, end_line, code_text = self._slice_lines(outer_node, source_lines)
        docstring = self._get_preceding_jsdoc(outer_node)
        decorators = self._extract_decorators(cls_node, outer_node)
        bases = self._extract_class_bases(cls_node)
        body_node = cls_node.child_by_field_name("body")
        calls = self._extract_calls(body_node, skip_nested_methods=True, own_name=qualified_name)
        summary = _first_summary_line(docstring, f"ClassDef {qualified_name}")

        chunks.append(
            AstCodeChunk(
                id=f"{file_path}:{qualified_name}:{start_line}",
                filePath=file_path,
                fileName=file_name,
                astNodeType="ClassDef",
                identifier=qualified_name,
                startLine=start_line,
                endLine=end_line,
                code=code_text,
                relevanceScore=0.0,
                docstring=docstring,
                parameters=[],
                decorators=decorators,
                language=language,
                repoFullName="local",
                summary=summary,
                imports=file_imports,
                calls=calls,
                bases=bases,
            )
        )

        # Traverse class body methods & arrow-function fields
        if body_node is None:
            return
        new_scope = parent_scope + [name]
        for member in body_node.named_children:
            if member.type == "method_definition":
                method_name = self._node_field_text(member, "name")
                self._process_function_node(
                    fn_node=member,
                    outer_node=member,
                    name=method_name,
                    source_lines=source_lines,
                    file_path=file_path,
                    file_name=file_name,
                    language=language,
                    file_imports=file_imports,
                    chunks=chunks,
                    parent_scope=new_scope,
                )
            elif member.type in ("public_field_definition", "field_definition"):
                field_name = self._node_field_text(member, "name")
                val = member.child_by_field_name("value")
                fn_inner = self._unwrap_function_expr(val) if val else None
                if field_name and fn_inner is not None:
                    self._process_function_node(
                        fn_node=fn_inner,
                        outer_node=member,
                        name=field_name,
                        source_lines=source_lines,
                        file_path=file_path,
                        file_name=file_name,
                        language=language,
                        file_imports=file_imports,
                        chunks=chunks,
                        parent_scope=new_scope,
                    )

    def _process_type_like_node(
        self,
        type_node: tree_sitter.Node,
        outer_node: tree_sitter.Node,
        source_lines: List[str],
        file_path: str,
        file_name: str,
        language: str,
        file_imports: List[str],
        chunks: List[AstCodeChunk],
        parent_scope: List[str],
    ) -> None:
        name = self._node_field_text(type_node, "name")
        if not name:
            return
        qualified_name = ".".join(parent_scope + [name])
        start_line, end_line, code_text = self._slice_lines(outer_node, source_lines)
        docstring = self._get_preceding_jsdoc(outer_node)
        bases = self._extract_class_bases(type_node) if type_node.type == "interface_declaration" else []
        summary = _first_summary_line(docstring, f"ClassDef {qualified_name}")

        chunks.append(
            AstCodeChunk(
                id=f"{file_path}:{qualified_name}:{start_line}",
                filePath=file_path,
                fileName=file_name,
                astNodeType="ClassDef",
                identifier=qualified_name,
                startLine=start_line,
                endLine=end_line,
                code=code_text,
                relevanceScore=0.0,
                docstring=docstring,
                parameters=[],
                decorators=[],
                language=language,
                repoFullName="local",
                summary=summary,
                imports=file_imports,
                calls=[],
                bases=bases,
            )
        )

    def _unwrap_function_expr(self, value_node: Optional[tree_sitter.Node]) -> Optional[tree_sitter.Node]:
        """Unwrap direct arrow/function expressions and React.memo/forwardRef component wrappers."""
        if value_node is None:
            return None
        if value_node.type in ("arrow_function", "function_expression", "generator_function"):
            return value_node
        if value_node.type == "parenthesized_expression" and value_node.named_child_count > 0:
            return self._unwrap_function_expr(value_node.named_children[0])
        if value_node.type in ("as_expression", "satisfies_expression") and value_node.named_child_count > 0:
            return self._unwrap_function_expr(value_node.named_children[0])
        if value_node.type == "call_expression":
            fn_node = value_node.child_by_field_name("function")
            fn_text = fn_node.text.decode("utf-8", errors="replace").strip() if fn_node else ""
            if fn_text in _COMPONENT_WRAPPERS:
                args_node = value_node.child_by_field_name("arguments")
                if args_node and args_node.named_child_count > 0:
                    return self._unwrap_function_expr(args_node.named_children[0])
        return None

    def _process_variable_declaration(
        self,
        decl_node: tree_sitter.Node,
        outer_node: tree_sitter.Node,
        source_lines: List[str],
        file_path: str,
        file_name: str,
        language: str,
        file_imports: List[str],
        chunks: List[AstCodeChunk],
        parent_scope: List[str],
    ) -> None:
        declarators = [c for c in decl_node.named_children if c.type == "variable_declarator"]
        for declarator in declarators:
            name_node = declarator.child_by_field_name("name")
            value_node = declarator.child_by_field_name("value")
            if name_node is None or name_node.type != "identifier":
                continue
            var_name = name_node.text.decode("utf-8", errors="replace").strip()
            if not var_name:
                continue

            fn_inner = self._unwrap_function_expr(value_node)
            target_outer = outer_node if len(declarators) == 1 else declarator

            if fn_inner is not None:
                self._process_function_node(
                    fn_node=fn_inner,
                    outer_node=target_outer,
                    name=var_name,
                    source_lines=source_lines,
                    file_path=file_path,
                    file_name=file_name,
                    language=language,
                    file_imports=file_imports,
                    chunks=chunks,
                    parent_scope=parent_scope,
                )
            elif value_node is not None and value_node.type == "class":
                self._process_class_node(
                    cls_node=value_node,
                    outer_node=target_outer,
                    source_lines=source_lines,
                    file_path=file_path,
                    file_name=file_name,
                    language=language,
                    file_imports=file_imports,
                    chunks=chunks,
                    parent_scope=parent_scope,
                    name_override=var_name,
                )
            elif not parent_scope and outer_node.type == "export_statement":
                # Keep exported top-level constants / configs searchable (Assign)
                start_line, end_line, code_text = self._slice_lines(target_outer, source_lines)
                calls = self._extract_calls(value_node, own_name=var_name)
                chunks.append(
                    AstCodeChunk(
                        id=f"{file_path}:{var_name}:{start_line}",
                        filePath=file_path,
                        fileName=file_name,
                        astNodeType="Assign",
                        identifier=var_name,
                        startLine=start_line,
                        endLine=end_line,
                        code=code_text,
                        relevanceScore=0.0,
                        docstring=self._get_preceding_jsdoc(outer_node),
                        parameters=[],
                        decorators=[],
                        language=language,
                        repoFullName="local",
                        summary=f"Assign {var_name}",
                        imports=file_imports,
                        calls=calls,
                        bases=[],
                    )
                )
