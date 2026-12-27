# Flaricle migration plan

Flaricle will use Rust for fork-owned implementation wherever the browser can support it, TypeScript for code that needs JavaScript runtime semantics, and Gecko as its web and extension platform. The first milestone is a reproducible desktop baseline. The first implementation milestone is one replaceable module with an unchanged public contract and measured whole-browser behavior.

## What counts as migration

At fork point `75dd3802a34c`, Git tracks 164,142 files ending in `.js`, `.mjs`, `.cjs`, or `.jsx`. Of those, 70,690 are under `js/` and 64,308 under `testing/`. The tree also tracks 16,109 Rust files. These are filename counts. They include imported programs, generated sources, and tests whose input is JavaScript syntax. Use production behavior and ownership to define the backlog.

| Source and ownership | Preferred treatment | Condition for completion |
| --- | --- | --- |
| Fork-owned native logic and data-oriented browser services | Implement in Rust, using an existing Gecko interface where available | Callers pass the same contract tests, with bounded copying and compatible threading |
| Browser UI and privileged scripts | Move computation into Rust when a coarse call is viable. Author DOM and event orchestration in TypeScript | The packaged browser loads the same runtime URLs and preserves observable timing |
| Upstream-maintained browser modules | Track each Rust or TS candidate. Use incremental JSDoc checking during the transition | Each migrated module has an owner for rebases, fixes, and tests |
| Third-party crates, libraries, and JS packages | Prefer an upstream Rust implementation or a maintained replacement after comparison. Pin imported versions | Reproducible vendoring, license records, update owner, platform coverage, and parity tests |
| Generators, build tools, and test harnesses | Change the generator first. Evaluate Rust for standalone tools. Keep Mach as the build entry point | Identical generated contracts and successful clean, incremental, and packaged builds |
| Web content, installed add-ons, conformance inputs, and engine syntax tests | Execute JavaScript as supplied. Preserve original fixture bytes when syntax or source positions are under test | Unmodified programs pass on the fork. Newly authored test drivers can use TS |

Build an inventory by shipped package and module. Record ownership, language, reverse dependencies, process and thread, public interface, upstream churn, relevant suites, and baseline profile. Give every candidate a disposition, including a reason and a condition for reconsidering deferred ports. Count migrated modules and the remaining eligible production code separately from vendored code and fixtures.

## Keeping pace with Mozilla

`main` mirrors Mozilla Firefox. `upstream` points to Mozilla and `origin` points to the Flaricle fork. Keep fork-specific commits on `Flaricle`. From the development checkout, refresh the baseline with the following commands while `main` is free in all worktrees. Both updates require a fast-forward. If either command fails, inspect the divergence before proceeding.

```sh
git fetch --no-tags upstream refs/heads/main:refs/heads/main &&
  git push origin refs/remotes/upstream/main:refs/heads/main
```

Use `git log --oneline Flaricle..main` to list incoming commits and `git diff --stat Flaricle...main` to see the upstream files changed since the common ancestor. Reverse the operands in the three-dot diff to inspect the fork's changes. For a migrated module, keep a mapping from the original upstream paths and interfaces to the replacement and its contract tests. Review upstream commits touching those paths even when Git reports a clean merge.

Make all fork changes directly on `Flaricle`, including documentation, implementation, and upstream adaptations. When integrating a selected upstream revision, merge its exact SHA on `Flaricle`, adapt behavior for replaced modules, and record the upstream commit and regression test for each manual port. Run the affected suites and compare against a build of that same upstream SHA. Preserve merge ancestry so the next comparison starts at the last integrated revision.

## Migrated operations

The URL host classifier `IPv4Parser::EndsInANumber` calls `rust_net_host_ends_in_number` in the existing networking Rust helper. It borrows the host bytes and examines the last label to decide whether the caller should attempt IPv4 parsing. Numeric conversion and normalization remain the responsibility of `NormalizeIPv4`. When integrating changes to Mozilla's classifier, compare them with the Rust implementation and run `./mach gtest TestStandardURL.HostEndsInANumber` plus `./mach test netwerk/test/unit/test_standardurl.js`.

## Module boundaries

Start with private implementations inside the existing process model. Keep DOM objects, principals, and event-loop ownership on the Gecko side. Move a whole operation across an interface when possible. For example, a restore planner could take an ordered set of tab descriptors and a resource budget and return an ordered restore decision. The browser would still own tabs, dispatch events, and persist session state. This is a proposed seam to validate against real callers and profiles.

Each module owner documents inputs, outputs, ownership, cancellation, ordering, errors, shutdown, and any persisted format. Keep storage migrations readable by the rollback build or define a reversible migration before shipping. A Rust library should be testable with ordinary values. Its Gecko adapter handles XPCOM or generated native bindings. For a privileged JS caller, evaluate Gecko's existing UniFFI integration, measuring serialization, thread hops, and cancellation behavior. Put process boundaries where isolation or existing architecture requires them. A process per module would add memory and IPC costs. [Rust/C++ interop](https://firefox-source-docs.mozilla.org/writing-rust-code/cpp-interop.html) · [Rust calls from JS](https://firefox-source-docs.mozilla.org/rust-components/uniffi-bindgen-gecko-js-dev-guide/rust-calls.html)

Enforce allowed dependencies in CI for migrated modules. Expose a small public surface and keep implementation types private. Run module tests on internal changes and reverse-dependency tests on interface changes. Keep cross-browser integration runs for interactions that a module cannot verify, such as restoring a tab while an extension listens for navigation. Ownership and tests provide change isolation even where a native change still requires relinking the browser.

## Build tooling and dependencies

1. Keep one checkout and the existing Mach, moz.build, Cargo, packaging, and test entry points. Pin the known-good Rust, Clang, and Node toolchains in CI. Save the source revision, build options, target, and tool versions with each baseline. Exercise a clean build, an incremental rebuild, and installation from the release package.
2. Add each independent Rust implementation to the existing Cargo build graph. Generate the narrow native interface with the appropriate Gecko tooling. Test the pure implementation independently and run linked tests where Gecko services are required. Test error propagation, teardown, and calls on the owning thread. [Rust integration tests](https://firefox-source-docs.mozilla.org/testing-rust-code/index.html)
3. Pilot actual TypeScript emission on a small, fork-owned leaf module. Upstream currently type-checks JavaScript with JSDoc. Add a declared build action with a pinned TypeScript compiler, explicit inputs, transitive type dependencies, and object-directory outputs. Emit the runtime module under its existing packaged name, including the `.sys.mjs` suffix where required. Preserve lazy imports, resource substitutions, and script/module scope. Generate debugger source maps and verify that stacks resolve to the authored source. [Firefox TypeScript guide](https://firefox-source-docs.mozilla.org/code-quality/typescript/enabling.html) · [Compiler options](https://www.typescriptlang.org/docs/handbook/compiler-options.html)
4. Validate incremental invalidation by editing a type, renaming a source, and deleting a source. Check that stale modules disappear from the package. Run the pilot in local frontend builds, full builds, and CI packaging with offline dependencies. Keep a single authoritative source for each emitted file.
5. Review new dependencies against the current vendored graph. Compare target support, maintenance, transitive size, compile time, startup work, and steady-state allocations. Keep platform decoder and graphics APIs behind narrow adapters. A native Rust wrapper can own scheduling and resource management while drivers continue to supply accelerated operations.

## Firefox add-on compatibility

Treat the matching upstream Firefox revision as the behavioral reference. Preserve WebExtensions API schemas, permissions, process isolation, identifiers, storage, background lifecycle, event ordering, and content-script worlds. Keep the Firefox-compatible runtime available to existing extensions. Validate extension-visible browser identity and version ranges when branding changes. Extension IDs affect update lookup and ownership of stored data. [Add-on identifiers](https://extensionworkshop.com/documentation/develop/extensions-and-the-add-on-id/)

Run the upstream extension suites and use the same unmodified Manifest V2 and V3 fixture packages on upstream and Flaricle, with separate disposable profiles. Cover toolbar actions, content-script injection across navigation, messaging and disconnects, host permission grants and revocation, storage after restart, private windows, themes, and network filtering where the reference supports it. Compare observable events, values, permission prompts, and errors. Include one extension that watches tab restoration in the restore pilot.

Use temporary installs for rapid API tests. Separately exercise a normally signed XPI on the intended release configuration through installation, restart, update, disable/re-enable, and removal. Include a listed add-on and a self-distributed update fixture, and verify invalid signatures are rejected according to the reference policy. Record the extension versions and test expected behaviors against upstream first. Before distribution, verify the fork's actual access to listing, signing trust, blocklist, and update services. Desktop results apply only to the tested platforms and add-ons. [Temporary installation](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) · [Signed distribution and updates](https://extensionworkshop.com/documentation/publish/self-distribution/)

## Performance and release measurements

| User goal | Workload and measurements | First alternatives to compare |
| --- | --- | --- |
| Faster launch and loading | Cold and warm launch to usable window, session restore to first usable tab, replayed navigations to first contentful paint and largest contentful paint | Defer eager imports, shorten main-thread tasks, restore selected tab first, eliminate repeated reads |
| Lower RAM use | Collect AWSY reports and OS process-tree proportional set size on Linux at idle, after tab growth, after closing tabs, and after settling. Record peak and retained memory | Release stale references, bound caches, share immutable data, remove copies across interfaces |
| Responsive video | Fixed local media at 1080p60 and 4K where supported. Measure play-to-first-presented-frame, seek-to-frame, dropped frames, A/V drift, CPU, and memory. Repeat with hardware decoding and fallback, foreground and background, under scrolling and tab switching | Remove frame copies, bound decoder queues, fix scheduling, preserve hardware surfaces |
| Responsive interaction | Input-to-presentation delay and long main-thread tasks while opening tabs, typing in the address bar, and using an extension during playback | Batch work and move independent computation off the UI thread |

Use optimized upstream and fork builds with matched configuration, machine, thermal state, OS, driver, display, codec, profile snapshot, and extension set. Record raw samples and profiler traces. Interleave baseline and candidate runs. Start with 20 paired runs for timing, estimate variance, and increase samples before interpreting tail behavior. Report median, tail, absolute differences, and confidence intervals. Collect startup and RAM on low-memory hardware as well as on the development machine. Use local media and replayed pages to control network variation, then validate representative real journeys separately. [AWSY](https://firefox-source-docs.mozilla.org/performance/memory/awsy.html) · [Browsertime and MozPerftest](https://firefox-source-docs.mozilla.org/testing/perfdocs/developing.html)

Set numerical release budgets after baseline repeatability is known, before evaluating the candidate. Require compatibility checks to pass and the confidence interval for each critical regression to stay within its agreed budget. Promote a performance optimization when the target metric improves beyond measurement noise and the other workloads stay within budget. A Rust port can earn its place through ownership or maintainability at performance parity. Give that decision its own rationale. A rewrite alone establishes no speed or memory gain.

## Order of delivery

| Milestone | Deliverable and exit criterion |
| --- | --- |
| 0. Baseline | Reproducible upstream and fork packages, initial signed add-on matrix, workload recordings, memory reports, and results on the first platform. Confirm one browser can roll back using a disposable copy of a migrated profile. |
| 1. Two small pilots | Ship one TS leaf through the actual packaging path. Select a single deterministic Rust operation from a measured startup or restore path. Compare existing and new implementations on identical inputs and profile the entire call. If another operation dominates the measured delay, move the pilot there. |
| 2. First performance release | Address the largest verified cost among startup work, retained memory, and video scheduling. Document alternatives and compare the best existing-language fix against the Rust design. Run media, browser, and extension tests using both implementations during rollout. |
| 3. Expand by subsystem | Move one owned module at a time through storage, browser services, UI, media, and other native subsystems according to eligibility and measured value. Revisit high-coupling engine work after the interfaces, target matrix, and upstream maintenance cost are understood. |
| 4. Sustain the fork | Regularly merge upstream fixes, replay contract tests, audit the dependency inventory, and rerun performance comparisons. Remove the superseded implementation after the rollback window and retain its behavior fixtures. |

Start validation on Linux ARM64, the current build host. Select additional OS and hardware targets before claiming release support. The first decisions that would change the pilot are which add-ons are indispensable, which hardware exhibits playback problems, and whether daily use is dominated by fresh starts or large restored sessions.
