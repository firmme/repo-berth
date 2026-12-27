import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isDesktop, errorMessage } from "./api";
import { Modal } from "./components";

type Pending = {
  path: string;
  busy: boolean;
  conflict?: boolean;
  save: () => Promise<void>;
};
const Edits = createContext<Set<Pending> | null>(null);

export function usePendingEdit(active: boolean, edit: Pending) {
  const edits = useContext(Edits);
  useLayoutEffect(() => {
    if (!active || !edits) return;
    edits.add(edit);
    return () => {
      edits.delete(edit);
    };
  }, [active, edits, edit]);
}

export function CloseGuard({ children }: { children: ReactNode }) {
  const edits = useRef(new Set<Pending>()).current;
  const approve = useRef(() => {});
  const [pending, show] = useState<Pending[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!isDesktop) return;
    let disposed = false;
    let off: (() => void) | undefined;
    void import("@wailsio/runtime").then(({ Events }) => {
      if (disposed) return;
      approve.current = () => {
        void Events.Emit("editor:close-approved");
      };
      off = Events.On("editor:request-close", () => {
        if (!edits.size) return approve.current();
        setError("");
        show([...edits]);
      });
      void Events.Emit("editor:ready");
    });
    return () => {
      disposed = true;
      off?.();
    };
  }, [edits]);

  async function saveAndClose() {
    setSaving(true);
    setError("");
    try {
      for (const edit of [...edits]) {
        if (edit.busy) throw new Error("请等待文件操作完成后重试");
        await edit.save();
      }
      approve.current();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Edits.Provider value={edits}>
      {children}
      {!!pending.length && (
        <Modal
          title="关闭前保存修改？"
          onClose={() => show([])}
          closeDisabled={saving}
        >
          {pending.map((item, i) => (
            <p key={i}>
              {item.path}
              {item.conflict && "（仅保存草稿，冲突仍待解决）"}
            </p>
          ))}
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button disabled={saving} onClick={() => show([])}>
              取消
            </button>
            <button
              disabled={saving}
              onClick={() => {
                if ([...edits].some((e) => e.busy))
                  setError("请等待文件操作完成后重试");
                else approve.current();
              }}
            >
              不保存
            </button>
            <button
              className="primary"
              disabled={saving}
              onClick={saveAndClose}
            >
              {saving ? "保存中…" : "保存并关闭"}
            </button>
          </div>
        </Modal>
      )}
    </Edits.Provider>
  );
}
