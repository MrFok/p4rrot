import { useWorkspacePick } from "@/state/workspace-context";
import { usePerforceNavigation } from "@/state/use-perforce-navigation";
import { useActivityActions } from "@/state/activity-context";
import { errorCode } from "@/lib/native-error";
import { t, useTranslation } from "@/i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { CheckIcon, ChevronDownIcon, FolderOpenIcon, FolderTreeIcon, Loader2Icon, PlugIcon, PlusIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/git";
import { createExclusiveAction, createLatestRequest } from "@/lib/async-scope";
import { p4Api } from "@/lib/p4";
import type { P4Auth, P4ClientOption, P4DepotEntry, P4StreamOption } from "@/types/p4";
import { PathLabel } from "@/components/path-label";

export function CloneRepositoryDialog({
  open: isOpen,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {

  const [cloning, setCloning] = useState(false);
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (cloning) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-xl" showCloseButton={!cloning}>
        {/* The form unmounts when the dialog closes, so every open starts empty. */}
        {isOpen ? <P4CloneForm cloning={cloning} setCloning={setCloning} onOpenChange={onOpenChange} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function P4CloneForm({
  cloning,
  setCloning,
  onOpenChange,
}: {
  cloning: boolean;
  setCloning: (cloning: boolean) => void;
  onOpenChange: (open: boolean) => void;
}) {
  useTranslation();
  const { openWorkspace } = usePerforceNavigation();
  const { prefs, updatePrefs } = useWorkspacePick(["prefs", "updatePrefs"]);
  const { beginActivity, endActivity } = useActivityActions();
  const [port, setPort] = useState(prefs.p4Port);
  const [user, setUser] = useState(prefs.p4User);
  const [password, setPassword] = useState("");
  const [client, setClient] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const credentials = useMemo(() => ({ port: port.trim(), user: user.trim(), password, charset: prefs.p4Charset }), [port, user, password, prefs.p4Charset]);
  const [checkResult, setCheckResult] = useState<{
    scope: P4Auth;
    status: "checking" | "success" | "error";
    clients: P4ClientOption[] | null;
    error: string | null;
  } | null>(null);
  const currentCheck = checkResult?.scope === credentials ? checkResult : null;
  const checking = currentCheck?.status === "checking";
  const clients = currentCheck?.clients ?? null;
  const [connectionCheck] = useState(createLatestRequest);
  const checkingRequest = useRef(false);
  const cancelCheck = useRef<(() => void) | null>(null);
  const latestPrefs = useRef(prefs);
  const [mutation] = useState(createExclusiveAction);
  useLayoutEffect(() => () => {
    cancelCheck.current?.();
    checkingRequest.current = false;
  }, [credentials]);
  useLayoutEffect(() => { latestPrefs.current = prefs; }, [prefs]);

  function forgetCheck() {
    setCheckResult(null);
    setClient("");
  }

  function auth(): P4Auth {
    return credentials;
  }

  const selected = clients?.find((item) => item.name === client) ?? null;

  function check() {
    if (!credentials.port || !credentials.user || checkingRequest.current) return;
    checkingRequest.current = true;
    setClient("");
    setCheckResult({ scope: credentials, status: "checking", clients: null, error: null });
    cancelCheck.current = connectionCheck.run(
      () => p4Api.checkConnection(credentials),
      (checked) => {
        checkingRequest.current = false;
        setCheckResult({ scope: credentials, status: "success", clients: checked.clients, error: null });
        void updatePrefs({ ...latestPrefs.current, p4Port: credentials.port, p4User: credentials.user })
          .catch((error: unknown) => toast.error(t("desktop.cloneRepositoryDialog.connection_preferences_not_saved", { message: errorMessage(error) })));
      },
      (error) => {
        checkingRequest.current = false;
        const message = errorMessage(error);
        const detail = errorCode(error) === "p4LoginRequired" ? t("desktop.cloneRepositoryDialog.enter_the_password_for_this_user_and_try") : message;
        setCheckResult({
          scope: credentials,
          status: "error",
          clients: null,
          error: detail,
        });
        toast.error(detail);
      },
    );
  }

  const checkStatus = checking
    ? t("desktop.cloneRepositoryDialog.checking_connection")
    : currentCheck?.status === "success"
      ? t("desktop.cloneRepositoryDialog.connection_check_succeeded")
      : currentCheck?.status === "error"
        ? t("desktop.cloneRepositoryDialog.connection_check_failed")
        : "";

  async function openClient() {
    if (!selected || checking) return;
    await mutation.run(async () => {
      setCloning(true);
      const id = beginActivity(t("desktop.cloneRepositoryDialog.opening_workspace"), selected.name);
      try {
        const root = await p4Api.prepareClient(auth(), selected.name);
        openWorkspace(root);
        onOpenChange(false);
      } catch (error) {
        const message = errorMessage(error);
        toast.error(errorCode(error) === "p4LoginRequired" ? t("desktop.cloneRepositoryDialog.enter_the_password_for_this_user_and_try") : message);
      } finally {
        endActivity(id);
        setCloning(false);
      }
    });
  }

  function startCreate() { setCreateOpen(true); }

  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void openClient();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("desktop.appMenu.open_remote_repository")}</DialogTitle>
          <DialogDescription>
            {t("desktop.cloneRepositoryDialog.check_the_server_then_open_one_of_that")}</DialogDescription>
        </DialogHeader>
        <div className="mt-3 grid min-w-0 gap-4">
          <div className="grid gap-2">
            <Label htmlFor="p4-port">{t("desktop.cloneRepositoryDialog.server")}</Label>
            <Input
              id="p4-port"
              className="font-mono"
              autoFocus
              disabled={cloning || checking}
              value={port}
              onChange={(event) => {
                setPort(event.target.value);
                forgetCheck();
              }}
              placeholder="ssl:perforce.example.com:1666"
            />
          </div>
          <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
            <div className="grid gap-2">
              <Label htmlFor="p4-user">{t("desktop.cloneRepositoryDialog.user")}</Label>
              <Input
                id="p4-user"
                className="font-mono"
                disabled={cloning || checking}
                value={user}
                onChange={(event) => {
                  setUser(event.target.value);
                  forgetCheck();
                }}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="p4-password">{t("desktop.cloneRepositoryDialog.password")}</Label>
              <Input
                id="p4-password"
                type="password"
                disabled={cloning || checking}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  forgetCheck();
                }}
                placeholder={t("desktop.cloneRepositoryDialog.optional")}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={cloning || checking || !port.trim() || !user.trim()}
              aria-busy={checking}
              aria-label={checkStatus ? `${t("desktop.cloneRepositoryDialog.check_connection")}: ${checkStatus}` : undefined}
              title={currentCheck?.error || checkStatus || undefined}
              onClick={check}
            >
              <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center">
                {checking ? <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" />
                  : currentCheck?.status === "success" ? <CheckIcon className="size-4" />
                    : currentCheck?.status === "error" ? <XIcon className="size-4 text-destructive" /> : <PlugIcon className="size-4" />}
              </span>
              {t("desktop.cloneRepositoryDialog.check_connection")}</Button>
          </div>
          <span role="status" className="sr-only">{checkStatus}</span>
          <div className="grid gap-2">
            <Label>{t("desktop.cloneRepositoryDialog.client")}</Label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  disabled={cloning || !clients}
                  className="justify-between font-normal"
                >
                  <span className="min-w-0 truncate font-mono">
                    {selected ? selected.name : clients ? t("desktop.cloneRepositoryDialog.select_a_client") : t("desktop.cloneRepositoryDialog.check_the_connection_first")}
                  </span>
                  <ChevronDownIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-80 w-(--radix-dropdown-menu-trigger-width)">
                {(clients ?? []).map((item) => (
                  <DropdownMenuItem key={item.name} onClick={() => setClient(item.name)}>
                    <FolderTreeIcon />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-mono">{item.name}</span>
                      {item.stream ? <PathLabel path={item.stream} className="text-[11px] text-muted-foreground" />
                        : <span className="truncate font-mono text-[11px] text-muted-foreground" title={item.root}>{item.root}</span>}
                    </span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void startCreate()}><PlusIcon />{t("common.create")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <DialogFooter className="mt-4">
          <Button type="button" variant="outline" disabled={cloning} onClick={() => onOpenChange(false)}>
            {t("common.cancel")}</Button>
          <Button type="submit" disabled={!selected || cloning}>
            {cloning ? <Loader2Icon className="animate-spin" /> : null}
            {t("common.open")}</Button>
        </DialogFooter>
      </form>
      <CreateClientDialog
        open={createOpen}
        auth={auth()}
        cloning={cloning}
        onOpenChange={setCreateOpen}
        onCreate={async (request) => {
          await mutation.run(async () => {
            setCloning(true);
            const id = beginActivity(t("desktop.cloneRepositoryDialog.creating_workspace"), request.client);
            try {
              const connection = await p4Api.createWorkspace(request, id);
              openWorkspace(connection.root);
              setCreateOpen(false);
              onOpenChange(false);
            } catch (error) {
              const message = errorMessage(error);
              toast.error(errorCode(error) === "p4LoginRequired" ? t("desktop.cloneRepositoryDialog.enter_the_password_for_this_user_and_try") : message);
            } finally {
              endActivity(id);
              setCloning(false);
            }
          });
        }}
      />
    </>
  );
}

interface CreateClientDialogProps {
  open: boolean;
  auth: P4Auth;
  cloning: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (request: { port: string; user: string; password: string; client: string; root: string; stream: string; depotPath: string; charset: string }) => Promise<void>;
}

function CreateClientDialog(props: CreateClientDialogProps) {

  return <Dialog open={props.open} onOpenChange={(next) => !props.cloning && props.onOpenChange(next)}>
    <DialogContent className="sm:max-w-lg">
      {props.open ? <CreateClientForm {...props} /> : null}
    </DialogContent>
  </Dialog>;
}

function CreateClientForm({ auth, cloning, onOpenChange, onCreate }: CreateClientDialogProps) {
  useTranslation();
  const [client, setClient] = useState("");
  const [mapping, setMapping] = useState<"stream" | "depot">("stream");
  const [stream, setStream] = useState("");
  const [streamQuery, setStreamQuery] = useState("");
  const [depotPath, setDepotPath] = useState("");
  const [depotOpen, setDepotOpen] = useState(false);
  const [root, setRoot] = useState("");
  const [retry, setRetry] = useState(0);
  const [request] = useState(createLatestRequest);
  const { port, user, password, charset } = auth;
  const scope = useMemo(() => ({ auth: { port, user, password, charset }, retry }), [port, user, password, charset, retry]);
  const [streamResult, setStreamResult] = useState<{ scope: typeof scope; streams: P4StreamOption[] | null; error: string | null } | null>(null);
  useEffect(() => {
    return request.run(() => p4Api.listStreams(scope.auth),
      (streams) => setStreamResult({ scope, streams, error: null }),
      (error) => setStreamResult({ scope, streams: null, error: errorMessage(error) }));
  }, [request, scope]);
  const currentStreams = streamResult?.scope === scope ? streamResult : null;
  const streams = currentStreams?.streams ?? null;
  const target = mapping === "stream" ? stream.trim() : depotPath.trim();
  const canCreate = isClientName(client) && isDepotPath(target) && isAbsolutePath(root) && !cloning;
  const visibleStreams = (streams ?? [])
    .filter((item) => item.path.toLowerCase().includes(streamQuery.trim().toLowerCase()))
    .slice(0, 80);

  async function browse() {
    const selected = await open({ directory: true, multiple: false, title: t("desktop.cloneRepositoryDialog.choose_workspace_root") });
    if (typeof selected === "string") setRoot(selected);
  }

  return (
    <>
        <DialogHeader>
          <DialogTitle>{t("desktop.cloneRepositoryDialog.create_client")}</DialogTitle>
          <DialogDescription>{t("desktop.cloneRepositoryDialog.creates_a_client_syncs_it_and_opens_the")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-2">
            <Label htmlFor="new-p4-client">{t("desktop.cloneRepositoryDialog.client_name")}</Label>
            <Input
              id="new-p4-client"
              className="font-mono"
              autoFocus
              disabled={cloning}
              value={client}
              onChange={(event) => setClient(event.target.value)}
              placeholder="user_workspace"
            />
          </div>
          <div className="grid gap-2">
            <div className="flex gap-3 text-sm">
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={mapping === "stream"} disabled={cloning} onChange={() => setMapping("stream")} />
                {t("desktop.cloneRepositoryDialog.stream")}</label>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={mapping === "depot"} disabled={cloning} onChange={() => setMapping("depot")} />
                {t("desktop.cloneRepositoryDialog.depot_path")}</label>
            </div>
            {mapping === "stream" ? (
              <div className="grid min-w-0 grid-cols-1 gap-2">
                <Input
                  className="font-mono"
                  disabled={cloning}
                  value={streamQuery}
                  onChange={(event) => setStreamQuery(event.target.value)}
                  placeholder={streams ? t("desktop.cloneRepositoryDialog.filter_streams") : t("desktop.cloneRepositoryDialog.loading_streams")}
                />
                <div className="max-h-40 overflow-auto rounded-md border">
                  {currentStreams?.error ? (
                    <div role="alert" className="grid gap-2 px-3 py-2 text-xs text-destructive"><p className="break-words">{currentStreams.error}</p><Button variant="outline" size="xs" className="w-fit" onClick={() => setRetry((value) => value + 1)}>{t("common.retry")}</Button></div>
                  ) : streams === null ? (
                    <p role="status" className="px-3 py-2 text-xs text-muted-foreground">{t("desktop.cloneRepositoryDialog.loading_streams_2")}</p>
                  ) : visibleStreams.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-muted-foreground">{t("desktop.cloneRepositoryDialog.no_matching_streams")}</p>
                  ) : (
                    visibleStreams.map((item) => (
                      <button
                        key={item.path}
                        type="button"
                        className={`flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted/70 ${stream === item.path ? "bg-muted" : ""}`}
                        onClick={() => setStream(item.path)}
                      >
                        <PathLabel path={item.path} className="flex-1" />
                        {item.kind ? <span className="shrink-0 text-muted-foreground">{item.kind}</span> : null}
                      </button>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <Button type="button" variant="outline" className="justify-start font-mono font-normal" disabled={cloning} onClick={() => setDepotOpen(true)}>
                <span className="truncate">{depotPath || t("desktop.cloneRepositoryDialog.choose_depot_path")}</span>
              </Button>
            )}
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="new-p4-root">{t("desktop.cloneRepositoryDialog.local_root")}</Label>
            <div className="flex min-w-0 gap-2">
              <Input
                id="new-p4-root"
                className="min-w-0 font-mono"
                disabled={cloning}
                value={root}
                onChange={(event) => setRoot(event.target.value)}
                placeholder="C:\work\client"
              />
              <Button type="button" variant="outline" disabled={cloning} onClick={() => void browse()}>
                <FolderOpenIcon data-icon="inline-start" />
                {t("desktop.cloneRepositoryDialog.browse")}</Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={cloning} onClick={() => onOpenChange(false)}>
            {t("common.cancel")}</Button>
          <Button
            type="button"
            disabled={!canCreate}
            onClick={() =>
              void onCreate({
                ...auth,
                client: client.trim(),
                root: root.trim(),
                stream: mapping === "stream" ? stream.trim() : "",
                depotPath: mapping === "depot" ? depotPath.trim() : "",
              })
            }
          >
            {cloning ? <Loader2Icon className="animate-spin" /> : null}
            {t("common.create")}</Button>
        </DialogFooter>
        <DepotPicker
          open={depotOpen}
          auth={auth}
          onOpenChange={setDepotOpen}
          onPick={(path) => {
            setDepotPath(path);
            setDepotOpen(false);
          }}
        />
    </>
  );
}

function DepotPicker({ open: isOpen, auth, onOpenChange, onPick }: {
  open: boolean;
  auth: P4Auth;
  onOpenChange: (open: boolean) => void;
  onPick: (path: string) => void;
}) {

  return <Dialog open={isOpen} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-md">
      {isOpen ? <DepotPickerForm auth={auth} onClose={() => onOpenChange(false)} onPick={onPick} /> : null}
    </DialogContent>
  </Dialog>;
}

function DepotPickerForm({ auth, onClose, onPick }: {
  auth: P4Auth;
  onClose: () => void;
  onPick: (path: string) => void;
}) {
  useTranslation();
  const [path, setPath] = useState("//");
  const [retry, setRetry] = useState(0);
  const [request] = useState(createLatestRequest);
  const { port, user, password, charset } = auth;
  const scope = useMemo(() => ({ auth: { port, user, password, charset }, path, retry }), [port, user, password, charset, path, retry]);
  const [result, setResult] = useState<{ scope: typeof scope; entries: P4DepotEntry[] | null; error: string | null } | null>(null);
  useEffect(() => request.run(
    () => p4Api.listDepotDirs(scope.auth, scope.path === "//" ? "" : scope.path),
    (entries) => setResult({ scope, entries, error: null }),
    (error) => setResult({ scope, entries: null, error: errorMessage(error) }),
  ), [request, scope]);
  const current = result?.scope === scope ? result : null;
  const parent = depotParent(path);

  return <>
    <DialogHeader>
      <DialogTitle>{t("desktop.cloneRepositoryDialog.depot_path")}</DialogTitle>
      <DialogDescription className="truncate font-mono">{path}</DialogDescription>
    </DialogHeader>
    <div className="max-h-72 overflow-auto rounded-md border">
      {parent ? <Button variant="ghost" className="w-full justify-start rounded-none font-mono font-normal" onClick={() => setPath(parent)}>..</Button> : null}
      {current?.error ? (
        <div role="alert" className="grid gap-2 px-3 py-2 text-xs text-destructive"><p className="break-words">{current.error}</p><Button variant="outline" size="xs" className="w-fit" onClick={() => setRetry((value) => value + 1)}>{t("common.retry")}</Button></div>
      ) : current?.entries === undefined || current.entries === null ? (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">{t("desktop.cloneRepositoryDialog.loading_depot_folders")}</p>
      ) : current.entries.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">{t("desktop.cloneRepositoryDialog.no_subfolders")}</p>
      ) : current.entries.map((entry) => (
        <Button key={entry.path} variant="ghost" className="w-full justify-start rounded-none font-mono text-xs font-normal" onClick={() => setPath(entry.path)}><span className="truncate">{entry.path}</span></Button>
      ))}
    </div>
    <DialogFooter>
      <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
      <Button disabled={path === "//" || !current?.entries || Boolean(current.error)} onClick={() => onPick(path)}>{t("desktop.cloneRepositoryDialog.use_this_path")}</Button>
    </DialogFooter>
  </>;
}

function depotParent(path: string) {
  if (!path || path === "//") return null;
  const slash = path.lastIndexOf("/");
  if (slash <= 1) return "//";
  return path.slice(0, slash);
}

function isClientName(name: string) {
  const trimmed = name.trim();
  return trimmed.length > 0 && !/[\s\\/]/.test(trimmed);
}

function isDepotPath(value: string) {
  return /^\/\/\S+$/.test(value);
}

function isAbsolutePath(path: string) {
  const value = path.trim();
  return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("/") || value.startsWith("\\\\");
}
