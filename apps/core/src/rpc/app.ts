// The app's settings and catalog: projects, surfaces, models and the router, skills, secrets, desktop prefs and the
// v1 import. (Agents live in rpc/agents.ts.)

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BASE_PROJECT_ID, type Organization, type ProjectKind, siteOrigin } from "@apx/protocol";
import { declaresApp, declaresPage } from "../../../../packages/surfaces/src/kit.ts";
import { APX_DIR, holdsApxHome, holdsApxHomeMessage, moveLegacyFolder, needsFolderMove } from "../apc/folder.ts";
import { folderSettled, tellFolderMove } from "../apc/folder-notice.ts";
import { folderVersions, keepVersions } from "../apc/folder-versions.ts";
import { readOrganization, writeOrganization } from "../apc/org.ts";
import type { ApcSync } from "../apc/sync.ts";
import { writeProjectMeta } from "../apc/write.ts";
import { artifactDir } from "../domain/artifact-memory.ts";
import { ownerIdentity, saveOwnerIdentity } from "../domain/owner.ts";
import { ownerAgentOf } from "../domain/owner-work.ts";
import { inheritsFrom, parentProblem, publicProject } from "../domain/projects.ts";
import type { EngineIds } from "../domain/refs.ts";
import type { Store } from "../domain/store.ts";
import { summary } from "../domain/surfaces.ts";
import { usagePreferences } from "../engine-usage/preferences.ts";
import { badRequest, conflict, errorMessage, notFound } from "../errors.ts";
import { acpAgents, acpEngine } from "../harness/acp/agents.ts";
import { createEngineUsage, detectUsageEngines } from "../harness/engine-usage.ts";
import type { Harnesses } from "../harness/index.ts";
import { ONESHOT } from "../harness/oneshot.ts";
import { importFromV1 } from "../import/late.ts";
import { modelAnnouncements } from "../models/announcements.ts";
import type { Catalog } from "../models/catalog.ts";
import { modelSettings, refProblem } from "../models/choice.ts";
import { projectSecretName, type Secrets } from "../secrets.ts";
import type { Services } from "../services/registry.ts";
import { marksFor } from "../sign-in.ts";
import { withKit } from "../surface-kit.ts";
import { countUsage } from "../telemetry-counts.ts";
import { checkReadOnly } from "../tools/folders.ts";
import type { CallContext } from "./context.ts";
import { projectHelperHandlers } from "./project-helper.ts";
import type { Handlers } from "./router.ts";

export function appHandlers(deps: {
  store: Store;
  harnesses: Harnesses;
  secrets: Secrets;
  v1: { url: string; home: string };
  catalog: Catalog;
  apc: ApcSync;
  engines: EngineIds;
  home: string;
  services: Services;
  /** Whether this machine has Messages (a Mac). */
  imessage: boolean;
}) {
  const { store, harnesses, secrets } = deps;
  /**
   * The project an owner's agent names for a widget other than its chat's: the widget goes to that project, outside
   * its chat. Outsiders keep their chat's project; a project being moved keeps its widgets (DECISIONS.md#d-271).
   */
  const otherProjectOf = (p: { thread?: string | undefined; project?: string | undefined }, ctx: CallContext) => {
    const own = ctx.agent && store.threads.get(ctx.agent.thread_id);
    const here = own?.project_id ?? undefined;
    if (p.thread || !p.project || !own || here === p.project || !ownerAgentOf(store, ctx)) return undefined;
    if (store.projectProtection.list().some((x) => x.project === p.project || x.project === here))
      throw conflict("a project being moved keeps its widgets to itself until the move ends");
    return p.project;
  };
  const engineUsage = usagePreferences(
    store.settings,
    (enabled) =>
      createEngineUsage({
        status: () =>
          detectUsageEngines(undefined, [
            ...Object.entries(ONESHOT).map(([id, config]) => ({ id, label: config.label, command: config.binary })),
            ...acpAgents(store).map((agent) => ({ id: acpEngine(agent), label: agent.label, command: agent.command })),
          ]),
        enabled,
      }),
    () => secrets.listed("chatgpt_login"),
  );
  const models = modelSettings(store);
  /**
   * Where a new subproject of `parent` goes when no folder is named: inside its parent's folder, or (the base project's)
   * in APX's home like any project without one. Throws what the owner can act on.
   */
  const parentOf = (parent: string): { dir?: string } => {
    const why = parentProblem(store.projects, undefined, parent);
    if (why) throw badRequest(why);
    if (parent === BASE_PROJECT_ID) return {};
    const p = store.projects.get(parent);
    if (!p?.path) return {};
    if (!p.present) throw badRequest(`the folder of ${p.name} is not on disk right now`);
    return { dir: p.path };
  };
  /** A registered project's folder, when it is on disk. */
  const folderOf = (id: string) => {
    const p = store.projects.get(id);
    if (!p) throw notFound(`project ${id}`);
    if (!p.path || !p.present) throw badRequest(`the folder of ${p.name} is not on disk right now`);
    return p.path;
  };
  return {
    ...projectHelperHandlers(store),
    "owner.get": () => ownerIdentity(deps.store),
    "owner.set": (patch) => saveOwnerIdentity(deps.store, patch),
    "system.import_v1": async ({ keys, skills, services }) =>
      importFromV1(deps.apc, secrets, {
        ...deps.v1,
        v2Home: deps.home,
        keys,
        skills,
        // Only what v2 does not have yet: an import never overwrites the owner's own settings.
        services: services
          ? (list) =>
              list.flatMap(({ id, settings }) => {
                if (deps.services.has(id)) return [];
                deps.services.set(id, settings);
                return [id];
              })
          : undefined,
      }),
    "imessage.get": () => ({ available: deps.imessage, on: deps.imessage && store.settings.read("imessage").on }),
    "imessage.set": ({ on }) => {
      store.settings.write("imessage", { on });
      return { available: deps.imessage, on: deps.imessage && on };
    },
    "desktop.get": () => desktopPrefs(store),
    "desktop.set": (p) => {
      store.settings.write("desktop", p);
      return desktopPrefs(store);
    },
    "secrets.set": ({ name, value, login, field, project }) => {
      if (project && !store.projects.get(project)) throw notFound(`project ${project}`);
      const key = project ? projectSecretName(project, name) : name;
      if (login) {
        if (value !== undefined || (field != null && field !== "login"))
          throw badRequest("a sign-in is given as login alone");
        if (!secrets.setLogin(key, login)) throw badRequest("a sign-in needs a password");
      } else if (value !== undefined) {
        if (field === "login") throw badRequest("a sign-in is given as login, with a username and a password");
        // A plain value over a sign-in is no longer one.
        const was = secrets.field(key);
        secrets.set(key, value, field !== undefined ? field : value !== null && was === "login" ? null : undefined);
      } else if (field !== undefined) {
        if (field === "login" && !secrets.login(key)) throw badRequest("give the sign-in's username and password");
        if (!secrets.setField(key, field)) throw notFound(`variable ${name}`);
      } else throw badRequest("nothing to change");
      // Its sites follow what it is for: a sign-in is marked for both of its fields.
      const now = secrets.field(key);
      const sites = secrets.sites(key);
      if (now && sites.length)
        secrets.setSites(
          key,
          marksFor(
            now,
            sites.map((s) => s.origin),
            sites[0]?.kind ?? "password",
          ),
        );
      return { ok: true as const };
    },
    "secrets.set_sites": ({ name, project, sites }) => {
      if (project && !store.projects.get(project)) throw notFound(`project ${project}`);
      // An exact origin (scheme, host and port), or "*" for every site: nothing that could match more than the owner said.
      const clean = sites.map((s) => {
        const origin = s.origin === "*" ? "*" : siteOrigin(s.origin);
        if (!origin || (origin !== "*" && origin !== s.origin.replace(/\/$/, "")))
          throw badRequest(`not a site's address: ${s.origin}`);
        return { origin, kind: s.kind };
      });
      const key = project ? projectSecretName(project, name) : name;
      // A variable that says what it is for goes into that field (both, for a sign-in), whatever the kind sent.
      const field = secrets.field(key);
      const marked = field
        ? marksFor(
            field,
            clean.map((s) => s.origin),
            "password",
          )
        : clean;
      const unique = marked.filter((s, i) => marked.findIndex((o) => o.origin === s.origin && o.kind === s.kind) === i);
      if (!secrets.setSites(key, unique)) throw notFound(`variable ${name}`);
      return { sites: unique };
    },
    "models.list": async ({ refresh }) => {
      const engines = await deps.catalog.list(refresh);
      return { engines, announcements: modelAnnouncements(engines) };
    },
    "models.config": () => ({ default: models.defaultChoice(), router: models.router() }),
    "models.set_config": (p) => {
      const refs = [p.default?.model, ...(p.router?.chain ?? []), ...(p.router?.rules.map((r) => r.model) ?? [])];
      for (const ref of refs) {
        const why = ref ? refProblem(ref, deps.engines) : undefined;
        if (why) throw badRequest(why);
      }
      models.save(p);
      return { default: models.defaultChoice(), router: models.router() };
    },
    "projects.list": ({ include_unregistered }) => ({
      projects: store.projects.list(include_unregistered).map(publicProject),
      base: store.settings.read("base_project"),
    }),
    "projects.update_base": ({ name, description, kind, autonomy }) => {
      const cur = store.settings.read("base_project");
      const desc = description === undefined ? cur.description : description || undefined;
      const k = kind === undefined ? cur.kind : (kind ?? undefined);
      const auto = autonomy === undefined ? cur.autonomy : (autonomy ?? undefined);
      store.settings.write("base_project", {
        name: name ?? cur.name,
        ...(desc ? { description: desc } : {}),
        ...(k ? { kind: k } : {}),
        ...(auto ? { autonomy: auto } : {}),
      });
      return { base: store.settings.read("base_project") };
    },
    "org.get": ({ project }) => {
      if (!project) return store.settings.read("base_org");
      return readOrganization(folderOf(project));
    },
    "org.set": ({ project, organization }) => {
      const org = checkOrg(organization);
      if (!project) {
        store.settings.write("base_org", org);
        return store.settings.read("base_org");
      }
      const root = folderOf(project);
      try {
        writeOrganization(root, org);
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
      return readOrganization(root);
    },
    "projects.register": ({ path: dir, init }) => {
      let r: ReturnType<typeof deps.apc.register>;
      if (holdsApxHome(path.resolve(dir), deps.home)) throw badRequest(holdsApxHomeMessage(path.resolve(dir)));
      try {
        if (init) initProject(dir);
        r = deps.apc.register(dir);
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
      const project = store.projects.get(r.project);
      if (!project) throw notFound(`project ${r.project}`);
      return { project: publicProject(project), agents: r.agents };
    },
    "projects.move_folder": ({ project: id }) => {
      const project = store.projects.get(id);
      if (!project?.path) throw notFound(`project ${id}`);
      let moved: ReturnType<typeof moveLegacyFolder>;
      try {
        moved = moveLegacyFolder(project.path);
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
      const r = deps.apc.sync(id);
      const now = store.projects.get(id);
      if (!now) throw notFound(`project ${id}`);
      // Replaces the tray's notice about a move that had failed.
      if (moved.done && moved.files)
        tellFolderMove(store, now, { state: "moved", files: moved.files, kept: moved.kept });
      return { project: publicProject(now), agents: r.agents, ...moved };
    },
    "projects.folder_versions": ({ project: id }) => {
      const project = store.projects.get(id);
      if (!project?.path) throw notFound(`project ${id}`);
      return { files: folderVersions(project.path) };
    },
    "projects.keep_versions": ({ project: id, files }) => {
      const project = store.projects.get(id);
      if (!project?.path) throw notFound(`project ${id}`);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const saved_in = path.join(deps.home, "replaced-agent-files", id, stamp);
      try {
        keepVersions(project.path, files, saved_in);
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
      folderSettled(store, id);
      const r = deps.apc.sync(id);
      const now = store.projects.get(id);
      if (!now) throw notFound(`project ${id}`);
      return { project: publicProject(now), agents: r.agents, saved_in };
    },
    "projects.create": ({ name, kind, description, path: dir, parent }) => {
      const under = parent ? parentOf(parent) : undefined;
      const r = createProject(deps.apc, deps.home, { name, kind, description, path: dir }, under);
      if (parent) {
        // A path naming a folder already registered is that project: it is checked as itself.
        const why = parentProblem(store.projects, r.project, parent);
        if (why) throw badRequest(why);
        store.projects.setParent(r.project, parent);
      }
      const project = store.projects.get(r.project);
      if (!project) throw notFound(`project ${r.project}`);
      return { project: publicProject(project), agents: r.agents };
    },
    "projects.update": ({ project: id, name, description, kind, autonomy, read_only_folders, parent }) => {
      const project = store.projects.get(id);
      if (!project) throw notFound(`project ${id}`);
      if (parent) {
        const why = parentProblem(store.projects, id, parent);
        if (why) throw badRequest(why);
      }
      // Kept by APX like autonomy: a subproject keeps its folder, chats and agents when it moves or is detached.
      if (parent !== undefined && parent !== (project.parent ?? null))
        store.projects.setParent(id, parent ?? undefined);
      if (read_only_folders !== undefined) {
        let folders: string[];
        try {
          folders = checkReadOnly(deps.home, project, read_only_folders);
        } catch (err) {
          throw badRequest(errorMessage(err));
        }
        store.projects.setReadOnlyFolders(id, folders);
      }
      // Autonomy is APX's, not the folder's: it changes even with the folder away.
      if (autonomy !== undefined) store.projects.setAutonomy(id, autonomy ?? undefined);
      const meta = name !== undefined || description !== undefined || kind !== undefined;
      if (meta && !project.path) throw badRequest(`${project.name} has no folder to keep its settings in`);
      if (meta && !project.present) throw badRequest(`the folder of ${project.name} is not on disk right now`);
      if (meta && project.path) {
        try {
          writeProjectMeta(project.path, { name, description, kind });
        } catch (err) {
          throw badRequest(errorMessage(err));
        }
        deps.apc.sync(id);
      }
      const now = store.projects.get(id);
      if (!now) throw notFound(`project ${id}`);
      return { project: publicProject(now) };
    },
    "projects.sync": ({ project }) => deps.apc.sync(project),
    "projects.unregister": ({ project: id }) => {
      if (!store.projects.get(id)) throw notFound(`project ${id}`);
      deps.apc.unregister(id);
      return { ok: true as const };
    },
    "surfaces.list": ({ project_id, inherited }) => {
      const own = store.surfaces.list(project_id ? { project: project_id } : undefined);
      const from = inherited ? inheritsFrom(store.projects, project_id) : undefined;
      if (!from) return { surfaces: own };
      const taken = new Set(own.map((s) => s.name));
      return { surfaces: [...own, ...store.surfaces.apps(from.project).filter((s) => !taken.has(s.name))] };
    },
    "surfaces.get": ({ surface }) => {
      const s = store.surfaces.get(surface);
      if (!s) throw notFound(`surface ${surface}`);
      return { ...s, html: withKit(s.html) };
    },
    "surfaces.set_state": ({ surface, patch, replace }) => {
      if (Object.keys(patch).length > 200) throw badRequest("at most 200 keys per change");
      const state = store.surfaces.setState(surface, patch, replace);
      if (!state) throw notFound(`surface ${surface}`);
      return { state };
    },
    "surfaces.show": (p, ctx) => {
      if (p.project && !store.projects.get(p.project)) throw notFound(`project ${p.project}`);
      const elsewhere = otherProjectOf(p, ctx);
      const threadId = p.thread ?? (elsewhere ? undefined : ctx.agent?.thread_id);
      const thread = threadId ? store.threads.get(threadId) : undefined;
      if (threadId && !thread) throw notFound(`thread ${threadId}`);
      if (p.project && thread && thread.project_id !== p.project)
        throw badRequest(`thread ${thread.id} is not in project ${p.project}`);
      const project_id = thread ? thread.project_id : p.project;
      // A published widget is public: an agent may not change what its link shows; it makes a new one instead.
      const current = store.surfaces.byName(project_id, p.name);
      if (current?.share_path && ctx.actor !== "human")
        throw conflict(`widget "${p.name}" is published; use another name (the owner can unpublish it)`);
      return summary(
        store.surfaces.upsert({
          name: p.name,
          title: p.title,
          html: p.html,
          project_id,
          thread_id: thread?.id,
          created_by: ctx.agent?.id ?? "owner",
          pinned: p.pinned,
          // A page written as an app (its apx-surface meta) is one unless the call says otherwise.
          app: p.app ?? (declaresApp(p.html) ? true : undefined),
          page: p.page ?? (declaresPage(p.html) ? true : undefined),
          connect: p.connect,
        }),
      );
    },
    "surfaces.copy": ({ surface, project_id, pinned }) => {
      const from = store.surfaces.get(surface);
      if (!from) throw notFound(`surface ${surface}`);
      const target = project_id ?? undefined;
      if (target && !store.projects.get(target)) throw notFound(`project ${target}`);
      // A name the target already has gets a number, so the copy never overwrites a widget there.
      let name = from.name;
      for (let n = 2; store.surfaces.byName(target, name); n++) name = `${from.name.slice(0, 55)}-${n}`;
      return summary(
        store.surfaces.upsert({
          name,
          title: from.title,
          html: from.html,
          project_id: target,
          created_by: "owner",
          pinned,
          ...(from.page ? { page: true } : {}),
          ...(from.connect ? { connect: from.connect } : {}),
        }),
      );
    },
    "surfaces.update": ({ surface, pinned, app, page, in_apps }) => {
      if (pinned && (page ?? store.surfaces.get(surface)?.page))
        throw badRequest("a web page is a document, not a board tile: it cannot be pinned to a board");
      const s = store.surfaces.patch(surface, { pinned, app, page, in_apps });
      if (!s) throw notFound(`surface ${surface}`);
      return s;
    },
    "surfaces.remove": ({ surface }) => {
      const s = store.surfaces.get(surface);
      if (!s) throw notFound(`surface ${surface}`);
      let memory: string | undefined;
      try {
        memory = artifactDir(deps.home, { name: s.name, project_id: s.project_id });
      } catch {
        // A name from before artifact names were checked has no memory folder of its own to remove.
      }
      store.surfaces.remove(surface);
      // What it remembered goes with it; its source files (an agent's work in the project) stay.
      if (memory) fs.rmSync(memory, { recursive: true, force: true });
      return { removed: true as const };
    },
    "surfaces.share": ({ surface, shared }) => {
      const had = Boolean(store.surfaces.get(surface)?.share_path);
      const s = store.surfaces.share(surface, shared);
      if (!s) throw notFound(`surface ${surface}`);
      if (shared && !had) countUsage(store, "public_links");
      return s;
    },
    "engines.usage": ({ all }) => (all ? engineUsage.readAll() : engineUsage.read()),
    "engines.usage_preferences": () => engineUsage.get(),
    "engines.set_usage": ({ engine, enabled }) => engineUsage.set(engine, enabled),
    "engines.status": async ({ refresh }) => ({
      engines: await harnesses.status(refresh),
    }),
    "harness.tools": ({ token }) => ({
      tools: harnesses.gate(token).tools.map((t) => ({
        name: t.function.name,
        description: t.function.description,
        parameters: t.function.parameters,
      })),
    }),
    "harness.call": ({ token, tool, args }) => {
      const g = harnesses.gate(token);
      return g.execute(`${g.run.id}-x${randomUUID().slice(0, 8)}`, tool, args);
    },
  } satisfies Partial<Handlers>;
}

/** The quick chat opens with Option+Space unless the owner picked another shortcut. */
const desktopPrefs = (store: Store) => store.settings.read("desktop");

/**
 * A new project in `path` (made if missing, kept as it is otherwise) or, without one, in a free folder of its own
 * inside APX's home; registered. Throws a bad request the owner can act on.
 */
export function createProject(
  apc: ApcSync,
  home: string,
  p: {
    name?: string | undefined;
    kind?: ProjectKind | undefined;
    description?: string | undefined;
    path?: string | undefined;
  },
  /** A subproject's: `dir` is the parent's folder, where it goes when no path is given. */
  under?: { dir?: string | undefined } | undefined,
): ReturnType<ApcSync["register"]> {
  const typed = p.path?.replace(/^~(?=$|[/\\])/, os.homedir());
  if (typed && !path.isAbsolute(typed)) throw badRequest(`${p.path} is not a full path`);
  const root = typed
    ? path.resolve(typed)
    : freeFolder(under?.dir ?? path.join(home, "projects"), slugOf(p.name ?? ""));
  if (holdsApxHome(root, home)) throw badRequest(holdsApxHomeMessage(root));
  try {
    fs.mkdirSync(root, { recursive: true });
    initProject(root, p.name);
    writeProjectMeta(root, { name: p.name, kind: p.kind, description: p.description });
    return apc.register(root);
  } catch (err) {
    throw badRequest(errorMessage(err));
  }
}

/**
 * Makes a plain folder a project, writing only what is missing: AGENTS.md (named after it) and .apx/. A folder whose
 * files are still in .apc/ gets no empty .apx/: registering it moves them there.
 */
function initProject(dir: string, name?: string): void {
  const abs = path.resolve(dir);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return;
  const agents = path.join(abs, "AGENTS.md");
  if (!fs.existsSync(agents)) fs.writeFileSync(agents, `# ${name ?? path.basename(abs)}\n`);
  if (!needsFolderMove(abs)) fs.mkdirSync(path.join(abs, APX_DIR), { recursive: true });
}

/** A folder name from a project's name: "Ventas Q4 · Acme" → "ventas-q4-acme". */
const slugOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "project";

/** `<parent>/<slug>`, or `<slug>-2`, `-3`… when taken: a new project never lands in another's folder. */
function freeFolder(parent: string, slug: string): string {
  for (let n = 1; ; n++) {
    const dir = path.join(parent, n === 1 ? slug : `${slug}-${n}`);
    if (!fs.existsSync(dir)) return dir;
  }
}

/** Slugs are unique, and a role's area is one of the areas (a removed area leaves its roles general, as in v1). */
function checkOrg(org: Organization): Organization {
  const areas = [...new Map(org.areas.map((a) => [a.slug, a])).values()];
  const known = new Set(areas.map((a) => a.slug));
  const roles = [...new Map(org.roles.map((r) => [r.slug, r])).values()].map(({ area, ...r }) =>
    area && known.has(area) ? { ...r, area } : r,
  );
  return { areas, roles };
}
