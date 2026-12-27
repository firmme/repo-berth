import { memo, useState, useRef, useMemo, useLayoutEffect } from "react";
import { ArrowLeft, FileText, Save } from "lucide-react";
import { ErrorNotice, Loading } from "./components";
import { highlightCode, type LanguageId } from "./highlight";

const CodeLine = memo(function CodeLine({
  index,
  line,
  language,
}: {
  index: number;
  line: string;
  language: LanguageId;
}) {
  return (
    <span className="editor-line">
      <span className="editor-line-number">{index + 1}</span>
      <span
        className="editor-line-text"
        dangerouslySetInnerHTML={{ __html: highlightCode(line, language) }}
      />
    </span>
  );
});

export function DocumentEditor({
  editing,
  editorText,
  editorLanguage,
  wordWrap,
  editStats,
  dirty,
  editorLoading,
  editorSaving,
  editorError,
  readOnly,
  setEditorText,
  closeEditor,
  saveEditor,
}: {
  editing: string;
  editorText: string;
  editorLanguage: LanguageId;
  wordWrap: boolean;
  editStats: { additions: number; deletions: number };
  dirty: boolean;
  editorLoading: boolean;
  editorSaving: boolean;
  editorError: string;
  readOnly: boolean;
  setEditorText: (value: string) => void;
  closeEditor: () => void;
  saveEditor: () => void;
}) {
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const editorHighlightRef = useRef<HTMLPreElement>(null);
  const [position, setPosition] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(800);
  const lines = useMemo(() => editorText.split("\n"), [editorText]);
  const editorLineCount = lines.length;
  const cursorLine = useMemo(() => {
    let n = 1;
    for (let i = 0; i < position; i++) if (editorText[i] === "\n") n++;
    return n;
  }, [position, editorText]);
  // Wrapped lines have variable heights. Keep the native textarea for heavy wrapped documents.
  const highlight = useMemo(
    () =>
      (!wordWrap || (lines.length <= 1000 && editorText.length <= 100000)) &&
      !lines.some((l) => l.length > 4096),
    [lines, wordWrap],
  );
  const start = wordWrap
    ? 0
    : Math.min(lines.length, Math.max(0, Math.floor(scrollTop / 20) - 12));
  const end = wordWrap
    ? lines.length
    : Math.min(lines.length, Math.ceil((scrollTop + height) / 20) + 12);
  function syncScroll() {
    const area = editorRef.current,
      overlay = editorHighlightRef.current;
    if (area && overlay) {
      overlay.style.width = area.clientWidth + "px";
      overlay.style.height = area.clientHeight + "px";
      overlay.scrollTop = area.scrollTop;
      overlay.scrollLeft = area.scrollLeft;
    }
  }
  useLayoutEffect(syncScroll);
  useLayoutEffect(() => {
    const area = editorRef.current;
    if (!area || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setHeight(area.clientHeight);
      syncScroll();
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [editorLoading]);
  return (
    <div className="desktop-editor">
      <div className="desktop-diff-header">
        <button
          className="editor-back"
          aria-label="关闭编辑器"
          title="关闭编辑器"
          onClick={closeEditor}
        >
          <ArrowLeft size={16} />
        </button>
        <FileText size={16} />
        <strong>{editing}</strong>
        <span>
          {editorLineCount} 行 · 第 {cursorLine} 行
        </span>
        <span className="file-line-stats">
          {editStats.additions > 0 && (
            <span className="stat-add">+{editStats.additions}</span>
          )}
          {editStats.deletions > 0 && (
            <span className="stat-del">−{editStats.deletions}</span>
          )}
        </span>
        <span className="editor-actions">
          <button
            onClick={saveEditor}
            disabled={editorSaving || editorLoading || readOnly || !dirty}
          >
            <Save size={14} />
            {editorSaving ? "保存中…" : "保存"}
          </button>
        </span>
      </div>
      {editorError && (
        <div className="desktop-block-error">
          <ErrorNotice message={editorError} />
        </div>
      )}
      {editorLoading ? (
        <Loading />
      ) : (
        <div className="editor-body">
          <div className="editor-code">
            {highlight && (
              <pre
                ref={editorHighlightRef}
                className={"editor-highlight" + (wordWrap ? " wrap" : "")}
                aria-hidden="true"
              >
                <code
                  style={{
                    paddingTop: start * 20,
                    paddingBottom: (lines.length - end) * 20,
                  }}
                >
                  {lines.slice(start, end).map((line, i) => (
                    <CodeLine
                      key={start + i}
                      index={start + i}
                      line={line}
                      language={editorLanguage}
                    />
                  ))}
                </code>
              </pre>
            )}
            <textarea
              ref={editorRef}
              aria-label={`编辑 ${editing}`}
              value={editorText}
              spellCheck={false}
              wrap={wordWrap ? "soft" : "off"}
              readOnly={readOnly}
              className={(wordWrap ? "wrap " : "") + (highlight ? "" : "plain")}
              onChange={(e) => {
                setEditorText(e.target.value);
                setPosition(e.target.selectionStart);
              }}
              onScroll={(e) => {
                syncScroll();
                setScrollTop(e.currentTarget.scrollTop);
              }}
              onSelect={(e) => setPosition(e.currentTarget.selectionStart)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                  e.preventDefault();
                  if (!readOnly && dirty) void saveEditor();
                }
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
