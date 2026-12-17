import { lazyDialog } from "./workspace-dialogs";
export { SettingsDialog, CloneRepositoryDialog } from "./workspace-dialogs";

export const InitializeRepositoryDialog = lazyDialog(
  () => import("@/components/initialize-repository-dialog").then((module) => module.InitializeRepositoryDialog),
  (props) => props.open,
);

export const RepoSettingsDialog = lazyDialog(
  () => import("@/components/repo-settings-dialog").then((module) => module.RepoSettingsDialog),
  (props) => props.open,
);

export const AddRemoteDialog = lazyDialog(
  () => import("@/components/add-remote-dialog").then((module) => module.AddRemoteDialog),
  (props) => props.open,
);

export const ReflogDialog = lazyDialog(
  () => import("@/components/reflog-dialog").then((module) => module.ReflogDialog),
  (props) => props.open,
);

export const SparseCheckoutDialog = lazyDialog(
  () => import("@/components/sparse-checkout-dialog").then((module) => module.SparseCheckoutDialog),
  (props) => props.open,
);

export const LfsDialog = lazyDialog(
  () => import("@/components/lfs-dialog").then((module) => module.LfsDialog),
  (props) => props.open,
);

export const AddSubmoduleDialog = lazyDialog(
  () => import("@/components/submodule-dialogs").then((module) => module.AddSubmoduleDialog),
  (props) => props.open,
);

export const InteractiveRebaseDialog = lazyDialog(
  () => import("@/components/interactive-rebase-dialog").then((module) => module.InteractiveRebaseDialog),
  (props) => props.onto !== null,
);
