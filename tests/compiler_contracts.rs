//! Executable joins between compatibility claims, diagnostics, authoring and PHP behavior.

// Runs the `spacepress` binary: only with the cli feature (the browser build of the core has none).
#![cfg(feature = "cli")]
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// Writes an app module, creating its directory (app code lives under `sp/`).
fn write_app(path: impl AsRef<Path>, contents: impl AsRef<[u8]>) -> std::io::Result<()> {
    std::fs::create_dir_all(path.as_ref().parent().unwrap())?;
    std::fs::write(path, contents)
}

/// Copies a file into the app, creating its directory.
fn copy_app(from: impl AsRef<Path>, to: impl AsRef<Path>) -> std::io::Result<u64> {
    std::fs::create_dir_all(to.as_ref().parent().unwrap())?;
    std::fs::copy(from, to)
}

/// A project whose app is `source` and the files beside it: the sources go under `sp/` (the only
/// place app code loads from) and the root `spacepress.config.ts` re-exports `source`'s config.
fn project_from(project: &Path, source: &Path, siblings: &[&Path]) {
    let app = project.join("sp");
    std::fs::create_dir_all(&app).unwrap();
    for sibling in siblings {
        std::fs::copy(sibling, app.join(sibling.file_name().unwrap())).unwrap();
    }
    let name = source.file_name().unwrap().to_str().unwrap();
    std::fs::copy(source, app.join(name)).unwrap();
    std::fs::write(
        project.join("spacepress.config.ts"),
        format!("export {{ default }} from \"./sp/{name}\";\n"),
    )
    .unwrap();
}

fn first() -> Command {
    Command::new(env!("CARGO_BIN_EXE_spacepress"))
}

fn checked(project: &Path) -> (Output, Value) {
    let out = first().args(["check", "--json"]).arg(project).output().unwrap();
    let envelope = serde_json::from_slice(&out.stdout).unwrap_or_else(|e| {
        panic!(
            "invalid JSON: {e}\n{}\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        )
    });
    assert!(out.stderr.is_empty(), "{}", String::from_utf8_lossy(&out.stderr));
    (out, envelope)
}

fn php(script: &str, args: &[&Path]) -> Value {
    let out = Command::new("php").args(["-r", script]).args(args).output().unwrap();
    assert!(
        out.status.success(),
        "{}{}",
        String::from_utf8_lossy(&out.stderr),
        String::from_utf8_lossy(&out.stdout)
    );
    assert!(out.stderr.is_empty(), "{}", String::from_utf8_lossy(&out.stderr));
    serde_json::from_slice(&out.stdout).unwrap()
}

fn build_wp(project: &Path) -> PathBuf {
    let output = project.join("sp/dist/wp-content");
    let out = first().arg("build").arg(project).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    output
}

#[test]
fn registered_refusals_have_live_codes_and_no_stale_fixture_links() {
    let registry: Value = serde_json::from_str(include_str!("compatibility/registry.json")).unwrap();
    assert_eq!(registry["version"], 1);
    let mut ids = HashSet::new();
    for entry in registry["entries"].as_array().unwrap() {
        assert!(ids.insert(entry["id"].as_str().unwrap()));
        match entry["status"].as_str().unwrap() {
            "refused" => {
                let (out, report) = checked(&root().join(entry["fixture"].as_str().unwrap()));
                assert_eq!(out.status.code(), Some(1), "{entry}");
                assert_eq!(report["ok"], false);
                assert!(
                    report["diagnostics"].as_array().unwrap().iter().any(|d| {
                        d["code"] == entry["code"]
                            && d["message"]
                                .as_str()
                                .unwrap()
                                .contains(entry["message"].as_str().unwrap())
                    }),
                    "stale registry entry {entry}: {report}"
                );
            }
            "supported" | "divergence" => assert!(root().join(entry["evidence"].as_str().unwrap()).is_file()),
            other => panic!("invalid registry status: {other}"),
        }
    }
    assert!(ids.len() >= 5, "an empty registry cannot certify compatibility");
    let generated = Command::new("python3")
        .arg(root().join("scripts/compiler-contracts.py"))
        .arg("--check")
        .output()
        .unwrap();
    assert!(
        generated.status.success(),
        "{}",
        String::from_utf8_lossy(&generated.stderr)
    );
}

#[test]
fn json_check_groups_independent_module_errors_and_reports_utf16_columns() {
    let tmp = tempfile::tempdir().unwrap();
    let source = "import './a';\nimport './b';\n/*😀*/ abstract class SpacePress {}\nabstract class Second {}\nconst clock = Date.now();\n";
    let source = source.replace("'./a'", "'./sp/a'").replace("'./b'", "'./sp/b'");
    let source = source.as_str();
    std::fs::write(tmp.path().join("spacepress.config.ts"), source).unwrap();
    for name in ["a.ts", "b.ts"] {
        write_app(tmp.path().join("sp").join(name), "abstract class Imported {}\n").unwrap();
    }
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1));
    assert_eq!(report["schema"], "spacepress-diagnostics");
    assert_eq!(report["version"], 1);
    assert_eq!(report["offsetEncoding"], "utf-8");
    assert_eq!(report["positionEncoding"], "utf-16");
    assert_eq!(report["diagnostics"].as_array().unwrap().len(), 4, "{report}");
    assert_eq!(report["groups"].as_array().unwrap().len(), 1);
    assert_eq!(report["groups"][0]["sites"].as_array().unwrap().len(), 4);
    assert!(
        report["diagnostics"]
            .as_array()
            .unwrap()
            .iter()
            .all(|d| d["code"] == "F1101")
    );
    let loc = &report["diagnostics"][0]["location"];
    assert_eq!(loc["file"], "spacepress.config.ts");
    assert_eq!(loc["start"], source.find("abstract class SpacePress").unwrap());
    assert_eq!(loc["column"], "/*😀*/ ".encode_utf16().count() + 1);
    assert_eq!(loc["line"], 3);
    assert_eq!(report, checked(tmp.path()).1, "diagnostics must be deterministic");
    assert!(!tmp.path().join("sp/_generated").exists() && !tmp.path().join("sp/dist").exists());
    assert!(!tmp.path().join(".sp").exists());
    // A partially lowered program must never run the Date.now() declaration.
    assert!(!report.to_string().contains("F2101"));
    let human = first().arg("check").arg(tmp.path()).output().unwrap();
    assert_eq!(human.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&human.stderr).contains("abstract, ambient or generic classes"));
}

#[test]
fn successful_json_check_and_the_reusable_recipe_write_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    for file in ["spacepress.config.ts", "sp/seo.ts"] {
        copy_app(root().join("tests/recipes").join(file), tmp.path().join(file)).unwrap();
    }
    let (out, report) = checked(tmp.path());
    assert!(out.status.success(), "{report}");
    assert_eq!(report["ok"], true);
    assert_eq!(report["diagnostics"], json!([]));
    assert_eq!(report["groups"], json!([]));
    assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 2);
}

/// `spacepress check --json` lists each SQL index the deploy keeps and why it exists (spec §2.9).
/// A validator receives the input it checks: a `json<string[]>()` value can be an object, so its
/// parameter takes no PHP type and the validator's own `Array.isArray` answers (422, not a TypeError).
#[test]
fn a_validator_parameter_accepts_any_json_value() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("spacepress.config.ts"),
        "import { defineConfig, f, table } from \"spacepress\";\nexport const things = table({ tags: f.json<string[]>().default(() => []).validate((tags) => Array.isArray(tags) || \"Tags must be a list.\") });\nexport default defineConfig({ name: \"tags\" });\n",
    )
    .unwrap();
    let wp = build_wp(tmp.path());
    let functions = std::fs::read_to_string(wp.join("plugins/spacepress-app-tags/sp/app/functions.php")).unwrap();
    assert!(
        functions.contains("function things__validate__tags( $tags )"),
        "{functions}"
    );
    let out = php(
        r#"require $argv[1]; require $argv[2];
        echo json_encode([\SpacePressApp\things__validate__tags(new \SpacePress\JsObject(['a' => true]), new \SpacePress\JsObject())]);"#,
        &[
            &root().join("runtime/SpacePress/bootstrap.php"),
            &wp.join("plugins/spacepress-app-tags/sp/app/functions.php"),
        ],
    );
    assert_eq!(out, json!(["Tags must be a list."]));
}

/// `.index(fields, { unique? })` (spec §2.9): a compound index the migration creates and `spacepress check
/// --json` lists with its reason; a field the kind doesn't have is refused where it is written.
#[test]
fn a_declared_index_is_created_and_listed() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("spacepress.config.ts"),
        "import { defineConfig } from \"spacepress\";\nexport default defineConfig({ name: \"likes\" });\n",
    )
    .unwrap();
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const likes = table({ post: f.integer(), author: f.integer() }).index([\"post\", \"author\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(out.status.success(), "{report}");
    assert!(
        report["indexes"].as_array().unwrap().contains(&json!({ "table": "likes", "name": "idx_post_author", "unique": true, "columns": ["post", "author", "_live"], "reason": "declared with .index([\"post\", \"author\"], { unique: true })" })),
        "{report}"
    );
    let built = first().args(["build", "--quiet"]).arg(tmp.path()).output().unwrap();
    assert!(built.status.success(), "{}", String::from_utf8_lossy(&built.stderr));
    let init_dir = std::fs::read_dir(tmp.path().join("sp/_generated/migrations"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.is_dir())
        .expect("init migration folder");
    let sql = std::fs::read_to_string(init_dir.join("migration.sql")).unwrap();
    assert!(
        sql.contains("UNIQUE KEY `idx_post_author` (`post`, `author`, `_live`)"),
        "{sql}"
    );

    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const likes = table({ post: f.integer() }).index([\"psot\"]);\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success());
    let diagnostic = &report["diagnostics"][0];
    assert_eq!(
        diagnostic["message"], "`.index()` names `psot`, which is not a field of this kind",
        "{report}"
    );
    assert_eq!(diagnostic["help"], "did you mean `post`?");
}

#[test]
fn unique_indexes_reject_unbounded_or_overlong_text_and_emit_when_bounded() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("spacepress.config.ts"),
        "import { defineConfig } from \"spacepress\";\nexport default defineConfig({ name: \"bookings\" });\n",
    )
    .unwrap();

    // Compound unique index on unbounded text fails with F3001 and points at `.index(...)`.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const bookings = table({ therapist: f.text(), startsAt: f.text() })\n  .index([\"therapist\", \"startsAt\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    let d = &report["diagnostics"][0];
    assert_eq!(d["code"], "F3001", "{report}");
    assert_eq!(d["location"]["file"], "sp/schema.ts", "{report}");
    assert_eq!(d["location"]["endLine"], 3, "{report}");
    assert!(
        d["message"]
            .as_str()
            .is_some_and(|m| m.contains("`therapist`") && m.contains("191")),
        "{report}"
    );
    assert!(d["help"].as_str().is_some_and(|h| h.contains(".max(191)")), "{report}");

    // Compound unique index with `.max(192)` (over MySQL's 191-char utf8mb4 limit) fails with F3001.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const bookings = table({ therapist: f.text().max(64), startsAt: f.text().max(192) })\n  .index([\"therapist\", \"startsAt\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    let d = &report["diagnostics"][0];
    assert_eq!(d["code"], "F3001", "{report}");
    assert_eq!(d["location"]["endLine"], 3, "{report}");
    assert!(
        d["message"]
            .as_str()
            .is_some_and(|m| m.contains("`startsAt`") && m.contains("192")),
        "{report}"
    );
    assert!(d["help"].as_str().is_some_and(|h| h.contains(".max(191)")), "{report}");

    // Single-column `.index(..., { unique: true })` on unbounded text fails with F3001.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const codes = table({ code: f.text() }).index([\"code\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F3001", "{report}");

    // Single-column `.unique()` on `.max(192)` also fails with F3001.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const codes = table({ code: f.text().max(192).unique() });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F3001", "{report}");

    // Non-indexable column type (e.g. json) in a unique index fails with F3001 instead of silent omission.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const items = table({ key: f.text().max(64), meta: f.json() }).index([\"key\", \"meta\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F3001", "{report}");
    assert!(
        report["diagnostics"][0]["message"]
            .as_str()
            .is_some_and(|m| m.contains("`meta`") && m.contains("json")),
        "{report}"
    );

    // Post-backed collection rejects unique index on unbounded text and on core post fields.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { collection, f } from \"spacepress\";\nexport const bookings = collection({ title: f.text(), therapist: f.text(), startsAt: f.text().max(64) }).index([\"therapist\", \"startsAt\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F3001", "{report}");

    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { collection, f } from \"spacepress\";\nexport const bookings = collection({ title: f.text().max(64), sku: f.text().max(64) }).index([\"title\", \"sku\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F3001", "{report}");

    // Taxonomy collections also reject unique `.index()` instead of silently dropping it.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { taxonomy, f } from \"spacepress\";\nexport const topics = taxonomy({ code: f.text().max(64) }).index([\"code\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F3001", "{report}");
    assert!(
        report["diagnostics"][0]["message"]
            .as_str()
            .is_some_and(|m| m.contains("taxonomy")),
        "{report}"
    );

    // `extend("users", ...)` auth projections reject unique `.index()` instead of silently dropping it.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { extend, f } from \"spacepress\";\nexport const users = extend(\"users\", { fields: { badge: f.integer().optional() } }).index([\"badge\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F3001", "{report}");
    assert!(
        report["diagnostics"][0]["message"]
            .as_str()
            .is_some_and(|m| m.contains("`users`")),
        "{report}"
    );

    // An earlier non-unique `.index()` on the same columns cannot shadow a later unique `.index()`.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const pairs = table({ a: f.integer(), b: f.integer() }).index([\"a\", \"b\"]).index([\"a\", \"b\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F3001", "{report}");
    assert!(
        report["diagnostics"][0]["message"]
            .as_str()
            .is_some_and(|m| m.contains("conflicts with an earlier non-unique")),
        "{report}"
    );

    // Valid bounded text (<= 191 chars) and single-select enum columns succeed and emit UNIQUE KEY DDL.
    write_app(
        tmp.path().join("sp/schema.ts"),
        "import { table, f } from \"spacepress\";\nexport const bookings = table({ therapist: f.text().max(64), startsAt: f.text().max(191), kind: f.select([\"intake\", \"followup\"]) })\n  .index([\"therapist\", \"startsAt\"], { unique: true })\n  .index([\"therapist\", \"kind\"], { unique: true });\n",
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(out.status.success(), "{report}");
    let indexes = report["indexes"].as_array().unwrap();
    assert!(
        indexes.contains(&json!({
            "table": "bookings",
            "name": "idx_therapist_startsAt",
            "unique": true,
            "columns": ["therapist", "startsAt", "_live"],
            "reason": "declared with .index([\"therapist\", \"startsAt\"], { unique: true })"
        })),
        "{report}"
    );
    let built = first().args(["build", "--quiet"]).arg(tmp.path()).output().unwrap();
    assert!(built.status.success(), "{}", String::from_utf8_lossy(&built.stderr));
    let init_dir = std::fs::read_dir(tmp.path().join("sp/_generated/migrations"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.is_dir())
        .expect("init migration folder");
    let sql = std::fs::read_to_string(init_dir.join("migration.sql")).unwrap();
    assert!(
        sql.contains("UNIQUE KEY `idx_therapist_startsAt` (`therapist`, `startsAt`, `_live`)"),
        "{sql}"
    );
    assert!(
        sql.contains("UNIQUE KEY `idx_therapist_kind` (`therapist`, `kind`, `_live`)"),
        "{sql}"
    );
}

#[test]
fn json_check_lists_each_index_with_its_reason() {
    let tmp = tempfile::tempdir().unwrap();
    copy_app(
        root().join("examples/pantry/spacepress.config.ts"),
        tmp.path().join("spacepress.config.ts"),
    )
    .unwrap();
    copy_app(
        root().join("examples/pantry/sp/lib/fields.ts"),
        tmp.path().join("sp/lib/fields.ts"),
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(out.status.success(), "{report}");
    let indexes = report["indexes"].as_array().expect("an indexes list");
    let find = |table: &str, name: &str| {
        indexes
            .iter()
            .find(|i| i["table"] == table && i["name"] == name)
            .unwrap_or_else(|| panic!("no index {table}.{name} in {indexes:?}"))
            .clone()
    };
    assert_eq!(find("items", "PRIMARY")["reason"], "primary key");
    assert_eq!(
        find("items", "slug_unique"),
        json!({ "table": "items", "name": "slug_unique", "unique": true, "columns": ["slug", "_live"], "reason": "`slug` is .unique()" })
    );
    assert_eq!(
        find("items", "sp_items_locationId_fk")["reason"],
        "`locationId` references locations: MySQL indexes a foreign key"
    );
    // Inferred (spec §2.9): a field a compiled `where` or `orderBy` names gets an index, unless one
    // already starts with it. pantry's hooks and actions filter and order items by both.
    assert_eq!(
        find("items", "expiresOn_queried"),
        json!({ "table": "items", "name": "expiresOn_queried", "unique": false, "columns": ["expiresOn"], "reason": "`expiresOn` is in a compiled `where` or `orderBy`" })
    );
    assert!(find("items", "quantity_queried")["reason"].as_str().is_some());
    // `shopping_list.itemId` (filtered, and `.unique()`) and `items.id` (filtered, the primary key)
    // already lead an index: no second one.
    assert!(
        !indexes
            .iter()
            .any(|i| i["name"] == "itemId_queried" || i["name"] == "id_queried"),
        "a field already leading an index gets no second one: {indexes:?}"
    );
    assert!(
        indexes
            .iter()
            .all(|i| i["reason"].as_str().is_some_and(|r| !r.is_empty())),
        "{indexes:?}"
    );
}

#[test]
fn nested_presentation_reaches_scf_and_public_schema_without_storage_migrations() {
    let tmp = tempfile::tempdir().unwrap();
    let config = r#"import { collection, defineConfig, f } from "spacepress";
const notes = collection({
  title: f.text(),
  seo: f.group({ summary: f.text().ui({ label: "Display name", help: "<b>Plain text</b>", placeholder: "Jane", width: 50 }).optional() }).ui({ label: "SEO" }).optional(),
  rows: f.repeater({ value: f.text().ui({ label: "Row value", help: undefined, placeholder: undefined, width: undefined }).optional() }).optional(),
  content: f.blocks({ hero: { heading: f.text().ui({ label: "Heading" }).optional() } }).optional(),
  metadata: f.json().optional(),
}, { title: "title" });
export { notes }; export default defineConfig({ name: "presentation" });"#;
    std::fs::write(tmp.path().join("spacepress.config.ts"), config).unwrap();
    let content = build_wp(tmp.path());
    let schema = content.join("plugins/spacepress-app-presentation/sp/app/schema.php");
    let got = php(
        r#"
        require $argv[1];
        $schema = \SpacePress\Schema::load($argv[2]);
        $columns = $schema->collection('notes')['columns'];
        $field = \SpacePress\Wp\Scf::fieldFor($schema, 'field_seo', 'sp_seo', 'seo', $columns['seo'], []);
        $json = \SpacePress\Wp\Scf::fieldFor($schema, 'field_metadata', 'sp_metadata', 'metadata', $columns['metadata'], []);
        echo json_encode(['columns' => $columns, 'public' => $schema->describe()['collections']['notes']['columns'], 'field' => $field, 'json' => $json]);
    "#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php"), &schema],
    );
    let ui = json!({"label": "Display name", "help": "<b>Plain text</b>", "placeholder": "Jane", "width": 50});
    assert_eq!(got["columns"]["seo"]["fields"]["summary"]["ui"], ui);
    assert_eq!(got["public"]["seo"]["fields"]["summary"]["ui"], ui);
    assert_eq!(
        got["public"]["rows"]["fields"]["value"]["ui"],
        json!({"label": "Row value"})
    );
    assert_eq!(
        got["public"]["content"]["layouts"]["hero"]["heading"]["ui"]["label"],
        "Heading"
    );
    let field = &got["field"]["sub_fields"][0];
    assert_eq!(field["key"], "field_seo_summary");
    assert_eq!(field["name"], "summary");
    assert_eq!(field["label"], "Display name");
    assert_eq!(field["instructions"], "&lt;b&gt;Plain text&lt;/b&gt;");
    assert_eq!(field["placeholder"], "Jane");
    assert_eq!(field["wrapper"]["width"], 50);
    assert_eq!(got["json"]["instructions"], "Enter valid JSON.");
    let ledger = || -> Vec<(String, Vec<u8>)> {
        let mut out = Vec::new();
        for e in std::fs::read_dir(tmp.path().join("sp/_generated/migrations")).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                let name = p.file_name().unwrap().to_string_lossy().into_owned();
                out.push((name, std::fs::read(p.join("ops.json")).unwrap()));
            }
        }
        out.sort();
        out
    };
    let before = ledger();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        config.replace("width: 50", "width: 100"),
    )
    .unwrap();
    build_wp(tmp.path());
    assert_eq!(ledger(), before, "presentation changes cannot change storage");
    assert_eq!(ledger().len(), 1, "a presentation change planned a migration");
}

#[test]
fn malformed_ui_is_rejected_including_unknown_keys_nulls_and_fractional_widths() {
    for ui in [
        "null",
        "{ label: null }",
        "{ width: 2.5 }",
        "{ width: 0 }",
        "{ width: 256 }",
        "{ readOnly: true }",
        "{ help: () => 'effect' }",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!(
            "import {{ collection, f, defineConfig }} from 'spacepress'; const notes = collection({{ title: f.text().ui({ui}).optional() }}, {{ title: 'title' }}); export {{ notes }}; export default defineConfig({{}});"
        )).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{ui}: {report}");
        assert_eq!(report["diagnostics"][0]["code"], "F3101", "{ui}: {report}");
    }
}

#[test]
fn uri_vectors_agree_in_node_pure_evaluation_and_generated_php() {
    let values: Value = serde_json::from_str(include_str!("differential/uri-vectors.json")).unwrap();
    let node = Command::new("node").args(["--input-type=module", "-e",
        "const values = JSON.parse(process.argv[1]); process.stdout.write(JSON.stringify(values.map(v => [encodeURI(v), encodeURIComponent(v)])));"
    ]).arg(values.to_string()).output().unwrap();
    assert!(node.status.success());
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), format!(r#"
import {{ collection, f, defineConfig, mutation }} from "spacepress";
const values = {values};
const encoded = values.map(value => [encodeURI(value), encodeURIComponent(value)]);
const notes = collection({{ title: f.text(), result: f.json().default(encoded).optional() }}, {{ title: "title" }});
export {{ notes }}; const __encode = mutation({{}}, () => values.map(value => [encodeURI(value), encodeURIComponent(value)])); export {{ __encode as encode }}; export default defineConfig({{ name: "uri" }});
"#)).unwrap();
    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-uri/sp/app");
    let result = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['encode']['handler'];
        echo \SpacePress\Js::jsonStringify([\SpacePress\Js::decodeJson($schema['collections']['notes']['columns']['result']['default']['json']), $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null]))]);
    "#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php"), &app],
    );
    assert_eq!(result, json!([expected, expected]));
    let invalid = php(
        r#"
        require $argv[1];
        try { \SpacePress\Js::encodeURI("\xC0\xAF"); echo json_encode('accepted'); }
        catch (\SpacePress\JsError $e) { echo json_encode($e->jsName); }
    "#,
        &[&root().join("runtime/SpacePress/bootstrap.php")],
    );
    assert_eq!(invalid, "URIError");
}

#[test]
fn timers_run_only_while_the_request_waits_and_refuse_to_outlive_the_handler() {
    // A timer still pending when the handler returns would fire after the response in Node; the PHP
    // request ends first, so the runtime refuses at handler end and names the creation site.
    let tmp = tempfile::tempdir().unwrap();
    write_app(tmp.path().join("sp/timers.js"),
        "export function pending(){ setTimeout(() => {}, 5); return 1; }\nexport function cleared(){ const h = setTimeout(() => {}, 5); clearTimeout(h); AbortSignal.timeout(5); return 2; }\nexport function late(){ const h = setTimeout(() => {}, 'x'); return typeof h; }",
    )
    .unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';import {pending,cleared,late} from './sp/timers.js';const __pending = mutation({}, ()=>pending()); export { __pending as pending }; const __cleared = mutation({}, ()=>cleared()); export { __cleared as cleared }; const __late = mutation({}, ()=>late()); export { __late as late }; export default defineConfig({ name:'timers' });").unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"require $argv[1];$s=require $argv[2].'/schema.php';require $argv[2].'/functions.php';
        $out=[];
        foreach (['pending','cleared','late'] as $a) {
            $fn='\\SpacePressApp\\'.$s['actions'][$a]['handler'];
            try { $out[]=['ok', \SpacePress\Timers::run(fn() => $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user'=>null])))]; }
            catch (\SpacePress\JsError $e) { $out[]=[$e->jsName, $e->getMessage()]; }
            $out[]=\SpacePress\Timers::pending();
        }
        echo json_encode($out);"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-timers/sp/app"),
        ],
    );
    assert_eq!(
        result,
        json!([
            [
                "Error",
                "A setTimeout callback is still pending when the handler returns (timers.js:1:28); await it or clearTimeout it first"
            ],
            0,
            ["ok", 2],
            0,
            [
                "Error",
                "A setTimeout callback is still pending when the handler returns (timers.js:3:35); await it or clearTimeout it first"
            ],
            0
        ])
    );
    // runNext() advances a pinned clock instead of sleeping, runs exactly one callback in
    // (due, creation) order, and refuses waits past the request budget.
    let order = php(
        r#"require $argv[1];
        putenv('SP_NOW=1000'); putenv('SP_TIMER_BUDGET_MS=100');
        $log=[];
        \SpacePress\Timers::set(function() use (&$log) { $log[]='b'; }, 20);
        \SpacePress\Timers::set(function() use (&$log) { $log[]='a'; }, 10);
        \SpacePress\Timers::set(function() use (&$log) { $log[]='c'; }, 20);
        $signal = \SpacePress\JsAbortSignal::timeout(15);
        while (\SpacePress\Timers::runNext()) { $log[] = \SpacePress\Timers::clock(); }
        \SpacePress\Timers::set(function() {}, 500);
        try { \SpacePress\Timers::runNext(); $log[]='slept'; } catch (\SpacePress\JsError $e) { $log[]=$e->jsName; }
        // A throwing abort listener: dispatch continues (as in Node), then the error ends the
        // request where Node would report it as uncaught.
        $faulty = new \SpacePress\JsAbortController(); $seen = [];
        $faulty->signal->addEventListener('abort', function () use (&$seen) { $seen[] = 1; throw new \SpacePress\JsError('listener'); });
        $faulty->signal->addEventListener('abort', function () use (&$seen) { $seen[] = 2; });
        try { $faulty->abort(); } catch (\SpacePress\JsError $e) { $seen[] = $e->getMessage(); }
        echo json_encode([$log, $signal->aborted, $signal->reason->jsName, $seen]);"#,
        &[&root().join("runtime/SpacePress/bootstrap.php")],
    );
    assert_eq!(
        order,
        json!([
            ["a", 1010, 1015, "b", 1020, "c", 1020, "RangeError"],
            true,
            "TimeoutError",
            [1, 2, "listener"]
        ])
    );
}

#[test]
fn url_vectors_agree_in_node_and_generated_php() {
    // Every WHATWG urltestdata.json case (tests/differential/URL-WPT-NOTICE.txt) plus URLSearchParams
    // and setter cases, through checked JavaScript, compared with Node byte for byte.
    let dir = root().join("tests/differential");
    let wpt: Value = serde_json::from_str(include_str!("differential/url-wpt.json")).unwrap();
    let cases: Vec<Value> = wpt
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c.is_object())
        .map(|c| json!({ "input": c["input"], "base": c["base"] }))
        .collect();
    assert!(cases.len() > 800, "WPT subset shrank: {}", cases.len());
    let script = format!(
        "const m = await import({:?}); const cases = JSON.parse(process.argv[1]); process.stdout.write(JSON.stringify([m.parseAll(cases), m.searchParams(), m.invalid(), cases.map(c => URL.canParse(c.input))]));",
        format!("file://{}", dir.join("url.js").display())
    );
    let node = Command::new("node")
        .args(["--input-type=module", "-e", &script])
        .arg(Value::Array(cases.clone()).to_string())
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    copy_app(dir.join("url.js"), tmp.path().join("sp/url.js")).unwrap();
    std::fs::write(tmp.path().join("cases.json"), Value::Array(cases).to_string()).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
import { parseAll, searchParams, invalid } from "./sp/url.js";
const __probe = mutation({}, () => [searchParams(), invalid()]); export { __probe as probe }; export default defineConfig({ name: "url" });
"#,
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-url/sp/app");
    // parseAll takes a data argument the action input can't carry at this size; call the compiled
    // module function directly with the decoded cases.
    let result = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
        $probe = $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null]));
        $cases = \SpacePress\Js::decodeJson(file_get_contents($argv[3]));
        $parse = static function ($cases) {
            $props = ['href', 'origin', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'];
            $out = [];
            foreach ($cases->a as $c) {
                $base = \SpacePress\Js::dynamicGet($c, 'base');
                $parsed = \SpacePress\Js::dynamicStaticCall('URL', 'parse', new \SpacePress\JsArray($base === null ? [\SpacePress\Js::dynamicGet($c, 'input')] : [\SpacePress\Js::dynamicGet($c, 'input'), $base]));
                $out[] = $parsed === null ? null : new \SpacePress\JsArray(array_map(static fn ($p) => \SpacePress\Js::dynamicGet($parsed, $p), $props));
            }
            return new \SpacePress\JsArray($out);
        };
        $absolute = array_map(static fn ($c) => \SpacePress\JsUrl::canParse($c->p['input']), $cases->a);
        echo \SpacePress\Js::jsonStringify(new \SpacePress\JsArray([$parse($cases), ...$probe->a, new \SpacePress\JsArray($absolute)]));
    "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &app,
            &tmp.path().join("cases.json"),
        ],
    );
    assert_eq!(result[3], expected[3], "single-argument URL.canParse differs from Node");
    // URL parsing is checked against WPT's own expected values: Node lags the URL Standard on a
    // few newer cases, which the bundled parser already implements. Node remains the oracle for
    // the URLSearchParams and setter vectors, which WPT's urltestdata doesn't cover.
    let props = [
        "href", "origin", "protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash",
    ];
    let mut node_lags = 0;
    let cases_wpt: Vec<&Value> = wpt.as_array().unwrap().iter().filter(|c| c.is_object()).collect();
    for (i, (case, (have, node))) in cases_wpt
        .iter()
        .zip(
            result[0]
                .as_array()
                .unwrap()
                .iter()
                .zip(expected[0].as_array().unwrap()),
        )
        .enumerate()
    {
        let want = if case["failure"] == true {
            Value::Null
        } else {
            Value::Array(
                props
                    .iter()
                    .map(|p| match case.get(*p) {
                        Some(v) => v.clone(),
                        // origin is absent from a few cases; compare what Node computes there.
                        None => node[props.iter().position(|q| q == p).unwrap()].clone(),
                    })
                    .collect(),
            )
        };
        assert_eq!(have, &want, "WPT urltestdata case {i}: {}", case["input"]);
        node_lags += usize::from(node != &want);
    }
    // Node 22 fails 7 newer cases (trailing spaces in opaque paths, `^` in paths); more means drift.
    assert!(node_lags <= 7, "Node disagrees with WPT on {node_lags} cases");
    assert_eq!(
        result[1], expected[1],
        "URLSearchParams and setter vectors differ from Node"
    );
    assert_eq!(result[2], expected[2], "invalid URLs differ from Node");
}

#[test]
fn syntax_and_environment_failures_also_produce_a_complete_json_envelope() {
    let tmp = tempfile::tempdir().unwrap();
    let (out, missing) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1));
    assert_eq!(missing["diagnostics"][0]["code"], "F1003");
    assert_eq!(missing["diagnostics"][0]["location"], Value::Null);
    let relocated = tempfile::tempdir().unwrap();
    let (out, relocated_missing) = checked(relocated.path());
    assert_eq!(out.status.code(), Some(1));
    assert_eq!(missing["groups"][0]["id"], relocated_missing["groups"][0]["id"]);
    for (report, project) in [(&missing, tmp.path()), (&relocated_missing, relocated.path())] {
        assert!(
            report["diagnostics"][0]["message"]
                .as_str()
                .unwrap()
                .contains(project.to_str().unwrap())
        );
    }
    std::fs::write(tmp.path().join("spacepress.config.ts"), "const x = ;").unwrap();
    let (out, syntax) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1));
    assert_eq!(syntax["diagnostics"][0]["code"], "F1001");
}

#[test]
fn node_oracle_refuses_an_empty_selection_instead_of_reporting_success() {
    let tmp = tempfile::tempdir().unwrap();
    let config = tmp.path().join("empty.ts");
    std::fs::write(&config, "export default { actions: {} };").unwrap();
    let out = Command::new("node")
        .arg(root().join("tests/differential/run-node.mjs"))
        .arg(config)
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(out.stdout.is_empty());
    assert!(String::from_utf8_lossy(&out.stderr).contains("oracle executed no cases"));
}

/// A tagged template's cooked string with a lone UTF-16 surrogate can't be stored as UTF-8, so the
/// strings array is refused, except under `String.raw`, which reads only the raw source text.
#[test]
fn tagged_templates_refuse_lone_surrogates_except_under_string_raw() {
    for (handler, compiles) in [
        (r"() => String.raw`a\uD800b`", true),
        (
            r"() => { const t = (s: TemplateStringsArray) => s.raw[0]; return t`a\uD800b`; }",
            false,
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!(
                r#"
import {{ collection, f, defineConfig, mutation }} from "spacepress";
const notes = collection({{ title: f.text() }}, {{ title: "title" }});
const __raw = mutation({{}}, {handler});
export {{ notes, __raw as raw }}; export default defineConfig({{}});
"#
            ),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.success(), compiles, "{handler}: {report}");
        if !compiles {
            assert!(
                report["diagnostics"][0]["message"]
                    .as_str()
                    .unwrap()
                    .contains("lone UTF-16 surrogates"),
                "{handler}: {report}"
            );
        }
    }
}

#[test]
fn uri_encoding_refuses_coercion_and_discarded_arguments() {
    for expression in [
        "encodeURI(42)",
        "encodeURIComponent()",
        "encodeURI('a', 'b')",
        r"encodeURI('\uD800')",
    ] {
        for handler in [false, true] {
            let tmp = tempfile::tempdir().unwrap();
            let invocation = if handler {
                format!("() => {expression}")
            } else {
                expression.to_string()
            };
            std::fs::write(tmp.path().join("spacepress.config.ts"), format!(r#"
import {{ collection, f, defineConfig, mutation }} from "spacepress";
const result = {invocation};
const notes = collection({{ title: f.text() }}, {{ title: "title" }});
export {{ notes }}; const __encode = mutation({{}}, {handler_body}); export {{ __encode as encode }}; export default defineConfig({{}});
"#, handler_body = if handler { "result".to_string() } else { "() => result".to_string() })).unwrap();
            let (out, report) = checked(tmp.path());
            assert_eq!(out.status.code(), Some(1), "{expression}: {report}");
            assert_eq!(report["ok"], false);
            assert!(!tmp.path().join(".sp").exists());
        }
    }
}

#[test]
fn type_guards_validate_their_domains_and_boolean_returns() {
    for (helper, message) in [
        (
            "function guard(value: string): absent is string { return true; }",
            "must name one plain function parameter",
        ),
        (
            "function guard(value: number): value is string { return true; }",
            "must be assignable to parameter",
        ),
        (
            "function guard(value: undefined): value is null { return true; }",
            "must be assignable to parameter",
        ),
        (
            "async function guard(value: string): value is string { return true; }",
            "must be synchronous",
        ),
        (
            "function guard(value: string): value is string { return 1; }",
            "boolean",
        ),
        (
            "function guard(value: unknown) { if (typeof value === 'number') return true; return value.trim() !== ''; }",
            "unknown",
        ),
        ("function guard(value: unknown) { return value + 1; }", "ambiguous"),
        (
            "function guard(value: unknown, text: string | null) { return value + text; }",
            "ambiguous",
        ),
        (
            "function guard(value: unknown, texts: (string | null)[]) { return value + texts[0]; }",
            "ambiguous",
        ),
        (
            "function guard(value: unknown, numbers: number[]) { return value + numbers[0]; }",
            "ambiguous",
        ),
        (
            "function guard(value: unknown, texts: string[]) { return (value + texts[0]).length; }",
            "has no property",
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!(
                r#"
import {{ defineConfig, mutation }} from "spacepress";
{helper}
const __probe = mutation({{}}, () => guard); export {{ __probe as probe }}; export default defineConfig({{}});
"#
            ),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{helper}: {report}");
        assert!(
            report["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|diagnostic| { diagnostic["message"].as_str().unwrap().contains(message) }),
            "{helper}: {report}"
        );
    }
}

#[test]
fn unannotated_javascript_uses_checked_value_operations_without_weakening_typescript_unknown() {
    let tmp = tempfile::tempdir().unwrap();
    let helper = r#"
export function combine(left, right) { return left + right; }
export function read(value) { return value.trim(); }
const missing = undefined;
const nested = { missing: undefined };
export function absent() {}
export function missingKinds() { let empty; return [typeof missing, typeof nested.missing, typeof empty, empty === undefined, empty === null]; }
export function errorEffects() {
  let count = 0;
  const plain = Error(undefined, count++);
  const constructed = new TypeError(undefined, count++);
  try { throw new RangeError(undefined, count++); }
  catch (error) { return [plain.message, constructed.message, error.message, count]; }
}
export function replaceCount(value) { value.count = 'x'; }
export function replaceCopiedSlot(value) {
  const copied = [].slice.call([value]);
  copied[0] = { count: 'copy' };
  copied.push({ count: 'extra' });
}
export function methodOrder() {
  const object = { method: () => 1 };
  function narrowed(value) {
    if (typeof value === 'string') return value.replace(/^\//, '').replaceAll(/\/$/g, '');
    return '';
  }
  function borrowed(first, middle, last) {
    const slice = [].slice;
    const selected = slice.call(arguments, 1, -1);
    const empty = slice.call(arguments, 0, null);
    const copied = slice.apply(arguments, [0, undefined]);
    copied.push('copy');
    return { selected, empty, copied, array: slice.call([first, middle, last], 1, -1), original: Array.from(arguments), identity: slice === [].slice };
  }
  return { order: object.method(object.method = () => 2), computed: ['one', 'two']['join'](':'), narrowed: narrowed('/value/'), borrowed: borrowed('first', 'middle', 'last') };
}
export function objects(value) {
  const holder = {};
  holder.value = value;
  holder.value.count += 1;
  return holder.value;
}
"#;
    write_app(tmp.path().join("sp/helpers.mjs"), helper).unwrap();
    let mutation = r#"
function mutation() { const object = { count: 1 }; replaceCount(object); return object.count + 1; }
function copiedSlots(): number { const object = { count: 1 }; replaceCopiedSlot(object); return object.count + 1; }
function discardRest(...values: string[][]) { values.pop(); }
function optionalObject(value?: { count: number }) { return value ? value.count : 'absent'; }
function optionalArray(value?: string[]) { return value ? value.length : -1; }
function optionalString(value?: string) { return value ? value.trim() : 'absent'; }
function defaultArray(value: string[] = ['default']) { return value.length; }
function addressPatch(patch: { address?: { city: string } | null }) {
  let touched = false;
  let city = 'absent';
  if (patch.address !== undefined) { touched = true; city = patch.address?.city ?? 'null'; }
  return [touched, city];
}
function strictNull(value?: { count: number } | null) { return value !== null ? value?.count ?? 'undefined' : 'null'; }
function strictUndefined(value?: { count: number } | null) { return value !== undefined ? value?.count ?? 'null' : 'undefined'; }
function strictNullArray(value?: string[]) { return value !== null ? value?.length ?? -1 : -2; }
function nullishValues() {
  const object: { count: number } | null | undefined = undefined;
  const array: string[] | null | undefined = undefined;
  const text: string | null | undefined = undefined;
  return [optionalObject(undefined), optionalArray(undefined), optionalString(undefined), defaultArray(undefined), Boolean(object), Boolean(array), Boolean(text), addressPatch({}), addressPatch({ address: null }), addressPatch({ address: { city: 'Oslo' } }), strictNull(undefined), strictNull(null), strictUndefined(undefined), strictUndefined(null), strictNullArray(undefined)];
}
function nonempty() {
  let values = Array.from(['first']);
  values.reduce((all, value) => all.concat(value), ['start'].slice());
  const pattern = new RegExp('first', 'g');
  values = values.map(value => value.replace(pattern, 'second'));
  discardRest(values);
  return values[0];
}
"#;
    let expression = r#"({ nullish: nullishValues(), mutation: mutation(), copiedSlots: copiedSlots(), nonempty: nonempty(), method: methodOrder(), errors: errorEffects(), missingKinds: missingKinds(), number: combine(2, 3), string: combine('2', 3), missing: typeof absent(), object: objects({ count: 1 }), trimmed: read('  text  ') })"#;
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args(["--input-type=module-typescript", "-e", &format!("import {{combine, read, absent, objects, replaceCount, replaceCopiedSlot, methodOrder, missingKinds, errorEffects}} from './sp/helpers.mjs'; {mutation} process.stdout.write(JSON.stringify({expression}));")])
        .output().unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), format!(r#"
import {{ defineConfig, mutation as server }} from 'spacepress';
import {{ combine, read, absent, objects, replaceCount, replaceCopiedSlot, methodOrder, missingKinds, errorEffects }} from './sp/helpers.mjs';
{mutation}
function nullable(value: string | null) {{ return value.trim(); }}
const __probe = server({{}}, () => {expression}); export {{ __probe as probe }}; const __dynamicError = server({{}}, () => {{ try {{ read(2); return false; }} catch {{ return true; }} }}); export {{ __dynamicError as dynamicError }}; const __nullableError = server({{}}, () => {{ try {{ nullable(null); return false; }} catch {{ return true; }} }}); export {{ __nullableError as nullableError }}; export default defineConfig({{ name: 'js-values' }});
"#)).unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$result = [];
foreach (['probe', 'dynamicError', 'nullableError'] as $key) {
  $fn = '\\SpacePressApp\\' . $schema['actions'][$key]['handler'];
  $result[] = $fn(new \SpacePress\JsObject(), new \SpacePress\JsObject());
}
echo \SpacePress\Js::jsonStringify($result);
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-js-values/sp/app"),
        ],
    );
    assert_eq!(actual, json!([expected, true, true]));

    // The nonempty proof belongs to the container and must disappear through aliases.
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"
import { defineConfig, mutation } from 'spacepress';
const __probe = mutation({}, (): string => {
  const values = Array.from(['first']);
  const alias = values;
  alias.pop();
  return values[0];
}); export { __probe as probe }; export default defineConfig({});
"#,
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert!(
        report["diagnostics"]
            .as_array()
            .unwrap()
            .iter()
            .any(|diagnostic| diagnostic["message"].as_str().unwrap().contains("string | undefined")),
        "{report}"
    );

    // Borrowed mutators cannot bypass a typed caller's array element domain.
    write_app(
        tmp.path().join("sp/helpers.mjs"),
        "export function change(values) { const push = [].push; push.call(values, 'x'); }",
    )
    .unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"
import { defineConfig, mutation } from 'spacepress';
import { change } from './sp/helpers.mjs';
const __probe = mutation({}, (): number => {
  const values: number[] = [1];
  change(values);
  return values.reduce((sum, value) => sum + value, 0);
}); export { __probe as probe }; export default defineConfig({});
"#,
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert!(
        report["diagnostics"]
            .as_array()
            .unwrap()
            .iter()
            .any(|diagnostic| diagnostic["message"].as_str().unwrap().contains("push")),
        "{report}"
    );

    for (parameters, copied, field, argument) in [
        ("values", "values.slice()", "[0].count", "values"),
        ("values", "[].slice.call(values)", "[0].count", "values"),
        ("values", "[].slice[method](values, [])", "[0].count", "values"),
        ("", "[].slice.call(arguments)", "[0].count", "values[0]"),
        ("values", "[].slice.call(values)", "[0][0].count", "[values]"),
        ("", "[].slice.call(arguments)", "[0].count", "...values"),
        ("first, value", "[].slice.call([value])", "[0].count", "...values"),
    ] {
        write_app(tmp.path().join("sp/helpers.mjs"),
            format!("function mutate({parameters}) {{ const method = 'apply'; const copied = {copied}; copied{field} = 'x'; }} export function change(values) {{ mutate({argument}); }}"),
        )
        .unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            r#"
import { defineConfig, mutation } from 'spacepress';
import { change } from './sp/helpers.mjs';
const __probe = mutation({}, (): number => {
  const object = { count: 1 };
  const values = [object, object];
  change(values);
  return object.count + 1;
}); export { __probe as probe }; export default defineConfig({});
"#,
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{copied}: {report}");
        assert!(
            report["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|diagnostic| diagnostic["message"].as_str().unwrap().contains("JavaScript value")),
            "{copied}: {report}"
        );
    }
}

/// Byte values from imported JavaScript: every exported case of tests/differential/binary.mjs and
/// tests/differential/node/buffer.mjs runs under Node and as compiled PHP, including files-sdk's own
/// MD5 code, Blob reads and streams, and Buffer.
#[test]
fn binary_data_matches_node_through_generated_php() {
    let tmp = tempfile::tempdir().unwrap();
    for file in ["binary.mjs", "files-sdk-md5.mjs", "node/buffer.mjs"] {
        copy_app(
            root().join("tests/differential").join(file),
            tmp.path().join("sp").join(Path::new(file).file_name().unwrap()),
        )
        .unwrap();
    }
    std::fs::write(
        tmp.path().join("sp/cases.mjs"),
        "export * from './binary.mjs';\nexport * from './buffer.mjs';\n",
    )
    .unwrap();
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args([
            "--input-type=module",
            "-e",
            "import * as cases from './sp/cases.mjs'; const out = {}; for (const [name, run] of Object.entries(cases)) out[name] = await run(); process.stdout.write(JSON.stringify(out));",
        ])
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let names: Vec<&String> = expected.as_object().unwrap().keys().collect();
    assert!(names.len() >= 20, "{expected}");
    let actions: Vec<String> = names
        .iter()
        .map(|name| format!("export const {name} = mutation({{}}, async () => await cases.{name}());"))
        .collect();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        format!(
            "import {{ defineConfig, mutation }} from 'spacepress';\nimport * as cases from './sp/cases.mjs';\n{}\nexport default defineConfig({{ name: 'binary-tests' }});\n",
            actions.join("\n")
        ),
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $out = [];
        foreach ($schema['actions'] as $name => $action) {
            $fn = '\\SpacePressApp\\' . $action['handler'];
            try { $out[$name] = $fn(new \SpacePress\JsObject(), new \SpacePress\JsObject()); }
            catch (\Throwable $e) { $out[$name] = get_class($e) . ': ' . $e->getMessage(); }
        }
        echo \SpacePress\Js::jsonStringify(new \SpacePress\JsObject($out));
    "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-binary-tests/sp/app"),
        ],
    );
    for name in &names {
        assert_eq!(
            actual[name.as_str()],
            expected[name.as_str()],
            "{name}: compiled byte behavior differs from Node"
        );
    }
    let bounds = php(
        r#"
        require $argv[1];
        ini_set('memory_limit', '32M');
        $buffer = \SpacePress\Node\Buffer::class();
        $bytes = \SpacePress\Node\Buffer::wrap('ab');
        $results = [$buffer->invoke('concat', [new \SpacePress\JsArray(), 40 * 1024 * 1024])->length];
        foreach ([
            ['concat', [new \SpacePress\JsArray([$bytes]), 40 * 1024 * 1024]],
            ['alloc', [40 * 1024 * 1024]],
            ['alloc', [12 * 1024 * 1024, 'x']],
            ['from', [new \SpacePress\JsObject(['length' => 40 * 1024 * 1024])]],
        ] as [$method, $args]) {
            try { $buffer->invoke($method, $args); $results[] = 'accepted'; }
            catch (\SpacePress\JsError $error) { $results[] = $error->node_code; }
        }
        $source = new \SpacePress\JsObject(['length' => 40 * 1024 * 1024]);
        foreach ([
            fn () => \SpacePress\JsArrayBuffer::allocate(40 * 1024 * 1024),
            fn () => \SpacePress\JsTypedArray::from('Uint8Array', [$source]),
            fn () => \SpacePress\JsTypedArray::construct('Uint16Array', [20 * 1024 * 1024]),
        ] as $allocate) {
            try { $allocate(); $results[] = 'accepted'; }
            catch (\SpacePress\JsError $error) { $results[] = $error->jsName; }
        }
        echo json_encode($results);
        "#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php")],
    );
    assert_eq!(
        bounds,
        serde_json::json!([
            0,
            "ERR_BUFFER_TOO_LARGE",
            "ERR_BUFFER_TOO_LARGE",
            "ERR_BUFFER_TOO_LARGE",
            "ERR_BUFFER_TOO_LARGE",
            "RangeError",
            "RangeError",
            "RangeError"
        ])
    );
    // JSON has no byte type: an action result holding bytes is refused, with the text fix.
    let refused = php(
        r#"
        require $argv[1];
        $bytes = \SpacePress\JsTypedArray::fromBytes('ab');
        try { \SpacePress\JsBinary::refuseWire(new \SpacePress\JsObject(['v' => new \SpacePress\JsArray([$bytes])]), 'action a'); echo 'null'; }
        catch (\SpacePress\JsError $e) { echo json_encode([$e->jsName, $e->getMessage()]); }
    "#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php")],
    );
    assert_eq!(refused[0], "TypeError");
    let message = refused[1].as_str().unwrap();
    assert!(
        message.contains("Uint8Array at .v.0") && message.contains("TextDecoder"),
        "{message}"
    );
}

#[test]
fn node_ciphers_and_zlib_match_node_through_generated_php() {
    let oracle = Some("symmetric-oracle.mjs");
    node_builtin_cases("crypto-cipher.mjs", &[], oracle);
    node_builtin_cases("zlib.mjs", &[], oracle);
}

/// Compare a Node module's exports with compiled PHP. An optional Node-only oracle can supply
/// per-case inputs and verify randomized output with the real Node APIs.
fn node_builtin_cases(source: &str, siblings: &[&str], oracle: Option<&str>) {
    let tmp = tempfile::tempdir().unwrap();
    let fixtures = root().join("tests/differential/node");
    let project = tmp.path();
    for file in std::iter::once(source).chain(siblings.iter().copied()).chain(oracle) {
        copy_app(fixtures.join(file), project.join("sp").join(file)).unwrap();
    }
    std::fs::write(
        project.join("runner.mjs"),
        r#"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const [source, oracleName, compare] = process.argv.slice(2);
const cases = await import("./sp/" + source);
const oracle = oracleName ? await import("./sp/" + oracleName) : null;
if (compare) {
  const expected = JSON.parse(readFileSync("./expected.json"));
  const { results, phpVersion } = JSON.parse(readFileSync("./actual.json"));
  assert.deepEqual(Object.keys(results).sort(), Object.keys(expected).sort());
  for (const [name, entry] of Object.entries(expected)) {
    try {
      if (oracle) oracle.check(name, entry.input, entry.output, results[name], phpVersion);
      else assert.deepEqual(results[name], entry.output);
    } catch (error) {
      throw new Error(name + ": compiled behavior differs from Node", { cause: error });
    }
  }
} else {
  const expected = {};
  for (const [name, run] of Object.entries(cases)) {
    const input = oracle ? oracle.inputFor(name) : {};
    expected[name] = { input, output: await run(input) };
  }
  process.stdout.write(JSON.stringify(expected));
}
"#,
    )
    .unwrap();
    let node = || {
        let mut command = Command::new("node");
        command
            .current_dir(project)
            .args(["runner.mjs", source, oracle.unwrap_or("")]);
        command
    };
    let node_output = node().output().unwrap();
    assert!(
        node_output.status.success(),
        "{}",
        String::from_utf8_lossy(&node_output.stderr)
    );
    let expected: Value = serde_json::from_slice(&node_output.stdout).unwrap();
    let cases = expected.as_object().unwrap();
    assert!(!cases.is_empty(), "no oracle cases for {source}");
    let actions: Vec<String> = cases
        .keys()
        .map(|name| {
            format!("export const {name} = mutation({{}}, async (_ctx, input: {{}}) => await cases.{name}(input));")
        })
        .collect();
    std::fs::write(project.join("expected.json"), &node_output.stdout).unwrap();
    std::fs::write(
        project.join("spacepress.config.ts"),
        format!(
            "import {{ defineConfig, mutation }} from 'spacepress';\nimport * as cases from './sp/{source}';\n{}\nexport default defineConfig({{ name: 'node-builtin-tests' }});\n",
            actions.join("\n"),
        ),
    )
    .unwrap();
    let content = build_wp(project);
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $expected = \SpacePress\Js::jsonParse(file_get_contents($argv[3]));
        $results = [];
        foreach ($schema['actions'] as $name => $action) {
            $fn = '\\SpacePressApp\\' . $action['handler'];
            $input = $expected->p[$name]->p['input'];
            try { $results[$name] = $fn(new \SpacePress\JsObject(), $input); }
            catch (\Throwable $e) { throw new \RuntimeException($name . ': ' . $e->getMessage(), 0, $e); }
        }
        echo \SpacePress\Js::jsonStringify(new \SpacePress\JsObject([
            'results' => new \SpacePress\JsObject($results), 'phpVersion' => PHP_VERSION_ID,
        ]));
        "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-node-builtin-tests/sp/app"),
            &project.join("expected.json"),
        ],
    );
    std::fs::write(project.join("actual.json"), serde_json::to_vec(&actual).unwrap()).unwrap();
    let compared = node().arg("compare").output().unwrap();
    assert!(
        compared.status.success(),
        "{}",
        String::from_utf8_lossy(&compared.stderr)
    );
}

#[test]
fn node_keys_match_node_through_generated_php() {
    node_builtin_cases("crypto-keys.mjs", &["keys/fixtures.mjs"], Some("keys/oracle.mjs"));
}

#[test]
fn binary_globals_refuse_shared_memory_and_typed_code_with_fixes() {
    for (file, source, message, fix) in [
        (
            "helper.mjs",
            "export function make(){ return new SharedArrayBuffer(4); }",
            "`SharedArrayBuffer` isn't supported",
            "use ArrayBuffer",
        ),
        (
            "helper.mjs",
            "export function make(){ return new BigUint64Array(1); }",
            "`BigUint64Array` isn't supported",
            "DataView",
        ),
        (
            "helper.mjs",
            "export function make(){ return Uint8Array(2); }",
            "`Uint8Array` must be called with `new`",
            "new Uint8Array",
        ),
        (
            "helper.mjs",
            "const made = new TextEncoder(() => 1); export function make(){ return made; }",
            "module-scope `TextEncoder` arguments must be plain data",
            "inside the function",
        ),
        (
            "helper.mjs",
            "const holder = { values: Uint8Array.of(1) }; export function make(){ return holder; }",
            "exists only while the config is built",
            "call or read its members directly",
        ),
        (
            "helper.ts",
            "export function make(): number { return new DataView(new ArrayBuffer(2)).byteLength; }",
            "`DataView` is only available in imported JavaScript so far",
            "pass text across",
        ),
        (
            "helper.ts",
            "export function make(): string { return btoa(\"x\"); }",
            "`btoa` is only available in imported JavaScript so far",
            "JavaScript or npm helper",
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        write_app(tmp.path().join("sp").join(file), source).unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!("import {{ defineConfig, mutation }} from 'spacepress';\nimport {{ make }} from './sp/{file}';\nconst __probe = mutation({{}}, () => {{ make(); return 1; }}); export {{ __probe as probe }}; export default defineConfig({{}});\n"),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{source}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(
            diagnostic["message"].as_str().unwrap().contains(message),
            "{source}: {report}"
        );
        assert!(diagnostic["location"].is_object(), "{report}");
        assert!(diagnostic["help"].as_str().unwrap().contains(fix), "{source}: {report}");
    }
}

#[test]
fn promise_jobs_generators_and_async_iteration_match_node_in_generated_php() {
    // Job order is observable in JavaScript: every log must match Node exactly.
    let cases = [
        "interleaving",
        "adoption",
        "combinators",
        "lateHandling",
        "generators",
        "pagination",
        "streams",
        "failures",
    ];
    let tmp = tempfile::tempdir().unwrap();
    copy_app(
        root().join("tests/differential/async.mjs"),
        tmp.path().join("sp/async.mjs"),
    )
    .unwrap();
    let script = format!(
        "import * as m from './sp/async.mjs'; const out = []; for (const name of {cases:?}) out.push(await m[name]()); await new Promise((r) => setTimeout(r, 0)); process.stdout.write(JSON.stringify(out));"
    );
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args(["--input-type=module", "-e", &script])
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let actions = cases
        .iter()
        .map(|name| format!("export const {name} = mutation({{}}, async () => await cases.{name}());"))
        .collect::<Vec<_>>()
        .join("\n");
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        format!(
            "import {{ defineConfig, mutation }} from 'spacepress';\nimport * as cases from './sp/async.mjs';\n{actions}\nexport default defineConfig({{ name: 'async-diff' }});\n"
        ),
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        &format!(
            r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$result = [];
foreach ({} as $key) {{
  $fn = '\\SpacePressApp\\' . $schema['actions'][$key]['handler'];
  $result[] = $fn(new \SpacePress\JsObject(), new \SpacePress\JsObject());
}}
echo \SpacePress\Js::jsonStringify(new \SpacePress\JsArray($result));
"#,
            serde_json::to_string(&cases).unwrap()
        ),
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-async-diff/sp/app"),
        ],
    );
    assert_eq!(actual, expected);

    // Handler end: an unhandled rejection and a promise nothing can settle are runtime errors.
    write_app(tmp.path().join("sp/async.mjs"),
        "export async function lost() { Promise.reject(new Error('lost')); return 1; }\nexport async function stuck() { await new Promise(() => {}); }\n",
    )
    .unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        "import { defineConfig, mutation } from 'spacepress';\nimport * as cases from './sp/async.mjs';\nexport const lost = mutation({}, async () => await cases.lost());\nexport const stuck = mutation({}, async () => await cases.stuck());\nexport default defineConfig({ name: 'async-diff' });\n",
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let errors = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$result = [];
foreach (['lost', 'stuck'] as $key) {
  $fn = '\\SpacePressApp\\' . $schema['actions'][$key]['handler'];
  try { $fn(new \SpacePress\JsObject(), new \SpacePress\JsObject()); $result[] = 'completed'; }
  catch (\SpacePress\JsError $e) { $result[] = $e->getMessage(); }
}
echo json_encode($result);
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-async-diff/sp/app"),
        ],
    );
    assert_eq!(
        errors,
        json!([
            "lost",
            "This promise can never settle: nothing left to run (awaited at spacepress.config.ts:4:47)"
        ])
    );
}

#[test]
fn documented_runtime_differences_are_measured_in_evaluation_and_compiled_php() {
    let expression = r#"[{ omitted: undefined, nested: { omitted: undefined, keep: 1 }, slots: [undefined] }, typeof undefined, typeof null, "🙂a".slice(2), "🙂".length, "🙂a"[2], "x🙂".split("", 1), [1, 2].includes(1, 1), [1, 2, 1].indexOf(1, -1), typeof [][0]]"#;
    let node = Command::new("node")
        .args(["-e", &format!("process.stdout.write(JSON.stringify({expression}));")])
        .output()
        .unwrap();
    assert!(node.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&node.stdout).unwrap(),
        json!([{"nested":{"keep":1},"slots":[null]}, "undefined", "object", "a", 2, "a", ["x"], false, 2, "undefined"])
    );
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), format!(r#"
import {{ collection, f, defineConfig, mutation }} from "spacepress";
const measured = {expression};
const notes = collection({{ title: f.text(), result: f.json().default(measured).optional() }}, {{ title: "title" }});
export {{ notes }}; const __measure = mutation({{}}, () => {expression}); export {{ __measure as measure }}; export default defineConfig({{ name: "differences" }});
"#)).unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['measure']['handler'];
        echo \SpacePress\Js::jsonStringify([\SpacePress\Js::decodeJson($schema['collections']['notes']['columns']['result']['default']['json']), $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null]))]);
    "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-differences/sp/app"),
        ],
    );
    assert_eq!(
        result,
        json!([
            [{"nested":{"keep":1},"slots":[null]}, "undefined", "object", "a", 2, "a", ["x"], false, 2, "undefined"],
            [{"nested":{"keep":1},"slots":[null]}, "undefined", "object", "a", 2, "a", ["x"], false, 2, "undefined"]
        ])
    );
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"const half = "🙂a".slice(1);"#,
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1));
    assert!(
        report["diagnostics"].as_array().unwrap().iter().any(|d| {
            d["message"].as_str().unwrap().contains("a lone UTF-16 surrogate")
                && d["help"]
                    .as_str()
                    .is_some_and(|fix| fix.contains("character boundaries"))
        }),
        "{report}"
    );
}

#[test]
fn static_commonjs_packages_match_node_through_generated_php() {
    // picomatch's shapes: relative and package `require`, destructured `require`,
    // `exports.x =` read back through `exports`, `module.exports = { … }`, a
    // function export with named exports for ESM importers, and evaluation order.
    let tmp = tempfile::tempdir().unwrap();
    let files: &[(&str, &str)] = &[
        (
            "node_modules/glob-lite/package.json",
            r#"{"name":"glob-lite","main":"index.js"}"#,
        ),
        (
            "node_modules/glob-lite/index.js",
            "'use strict';\nconst { log, add, isModule } = require('./lib/log');\nadd(isModule ? 'index' : 'wrong-this');\nconst escape = require('./lib/escape');\nconst { STAR } = require('./lib/constants');\nlog.push('after');\nfunction toSource(glob) { return glob.split(STAR).map(escape).join('[^/]*'); }\nmodule.exports = toSource;\n",
        ),
        (
            "node_modules/glob-lite/lib/log.js",
            "var __add = (this && this.__add) || function (list, entry) { list.push(entry); };\nexports.log = [];\nexports.add = (entry) => __add(exports.log, entry);\nexports.isModule = this === module.exports;\n",
        ),
        (
            "node_modules/glob-lite/lib/constants.js",
            "require('./log').log.push('constants');\nmodule.exports = { STAR: '*', SPECIAL: /[.+?^${}()|[\\]\\\\]/g };\n",
        ),
        (
            "node_modules/glob-lite/lib/escape.js",
            "const { SPECIAL } = require('./constants');\nrequire('./log').log.push('escape');\nexports.escape = (part) => part.replace(SPECIAL, '\\\\$&');\nmodule.exports = exports.escape;\n",
        ),
        (
            "node_modules/counts/package.json",
            r#"{"name":"counts","exports":{".":{"require":"./counts.cjs","import":"./missing.mjs"}}}"#,
        ),
        (
            "node_modules/counts/counts.cjs",
            "exports.limit = 3;\nexports.label = 'items';\n",
        ),
        (
            "sp/probe.cjs",
            "const toSource = require('glob-lite');\nconst { log } = require('glob-lite/lib/log');\nconst { limit, label } = require('counts');\nfunction run(glob) { return { source: toSource(glob), order: log.join(','), limit, label }; }\nmodule.exports = run;\n",
        ),
    ];
    for (path, source) in files {
        let path = tmp.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, source).unwrap();
    }
    std::fs::write(
        tmp.path().join("node.cjs"),
        "process.stdout.write(JSON.stringify(require('./sp/probe.cjs')('src/*.test.js')));",
    )
    .unwrap();
    let node = Command::new("node").arg(tmp.path().join("node.cjs")).output().unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    assert_eq!(
        expected,
        json!({"source": "src/[^/]*\\.test\\.js", "order": "index,constants,escape,after", "limit": 3, "label": "items"})
    );
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"
import { defineConfig, mutation } from "spacepress";
import run from "./sp/probe.cjs";
const __probe = mutation({ access: "anyone" }, (_ctx, input: { glob: string }) => run(input.glob)); export { __probe as probe }; export default defineConfig({ name: "commonjs" });
"#,
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
        echo \SpacePress\Js::jsonStringify($fn(\SpacePress\Seam::ctx(['user' => null]), new \SpacePress\JsObject(['glob' => 'src/*.test.js'])));
    "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-commonjs/sp/app"),
        ],
    );
    assert_eq!(result, expected);
}

#[test]
fn classes_match_node_through_generated_php_and_wire_client_types() {
    let tmp = tempfile::tempdir().unwrap();
    let config = root().join("tests/differential/classes.ts");
    std::fs::copy(&config, tmp.path().join("spacepress.config.ts")).unwrap();
    let js = tmp.path().join("node");
    let transpiled = Command::new(std::env::var_os("TSC").unwrap_or_else(|| "tsc".into()))
        .args(["--noCheck", "--target", "ES2022", "--module", "ESNext", "--outDir"])
        .arg(&js)
        .arg(config)
        .output()
        .unwrap();
    assert!(
        transpiled.status.success(),
        "{}{}",
        String::from_utf8_lossy(&transpiled.stdout),
        String::from_utf8_lossy(&transpiled.stderr)
    );
    let node = Command::new("node")
        .arg(root().join("tests/differential/run-node.mjs"))
        .arg(js.join("classes.js"))
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    assert_eq!(expected["complete"], true);
    let cases = expected["cases"].as_object().unwrap();
    assert_eq!(cases.len(), 6);
    assert!(cases.values().all(|result| result.get("data").is_some()), "{expected}");
    let content = build_wp(tmp.path());
    let runtime = content.join("plugins/spacepress-runtime/sp/bootstrap.php");
    let app = content.join("plugins/spacepress-app-class-tests/sp/app");
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $out = [];
        foreach ($schema['actions'] as $name => $action) {
            $fn = '\\SpacePressApp\\' . $action['handler'];
            try { $out[$name] = ['data' => $fn()]; }
            catch (\Throwable $e) { $out[$name] = ['error' => $e->getMessage()]; }
        }
        echo \SpacePress\Js::jsonStringify($out);
    "#,
        &[&runtime, &app],
    );
    assert_eq!(actual, expected["cases"], "compiled class behavior differs from Node");
    // The schema seam drops class identity and detaches fields, without traversing descriptors.
    let seam = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['classesWire']['handler'];
        $instance = $fn();
        $stored = \SpacePress\Seam::toPhp($instance, ['type' => 'json']);
        $input = \SpacePress\Seam::toJs($stored, ['type' => 'json']);
        $stored->p['count'] = 99;
        echo \SpacePress\Js::jsonStringify([
            'wire' => \SpacePress\Seam::toWire($instance),
            'identity' => [$instance->class !== null, $stored->class === null, $input->class === null],
            'detached' => [$instance->p['count'], $stored->p['count'], $input->p['count']],
        ]);
    "#,
        &[&runtime, &app],
    );
    assert_eq!(seam["wire"], expected["cases"]["classesWire"]["data"]);
    assert_eq!(seam["identity"], json!([true, true, true]));
    assert_eq!(seam["detached"], json!([5, 99, 5]));
    std::fs::write(
        tmp.path().join("class-client.ts"),
        r#"
import type { Actions } from './sp/_generated/client/types';
declare const instance: Actions['classesWire']['output'];
const count: number = instance.count;
const label: string = instance.label;
declare const derived: Actions['classesMutation']['output']['c'];
const inherited: string = derived.label;
const overridden: number = derived.count;
const extra: number = derived.extra;
declare const baseCall: Actions['classesBaseArgument']['output'];
const virtualResult: number = baseCall;
// @ts-expect-error Methods are not restored by JSON.
instance.inc(1);
declare const effects: Actions['classesEffects']['output'];
const changed: number = effects.count;
// @ts-expect-error A method mutation widens the numeric literal read.
const literal: 0 | 1 = effects.count;
// @ts-expect-error The class method clears the narrowed value.
const narrowed: { n: number } = effects.maybe;
// @ts-expect-error A virtual override clears the helper's argument.
const virtual: { n: number } = effects.virtual;
// @ts-expect-error Static updates widen literal reads.
const staticLiteral: 0 | 1 = effects.staticCount;
// @ts-expect-error Static object fields share captured module data.
const sharedLiteral: 0 | 1 = effects.sharedCount;
"#,
    )
    .unwrap();
    let types = Command::new(std::env::var_os("TSC").unwrap_or_else(|| "tsc".into()))
        .args([
            "--strict",
            "--noEmit",
            "--target",
            "ES2022",
            "--module",
            "ESNext",
            "--moduleResolution",
            "bundler",
        ])
        .arg(tmp.path().join("class-client.ts"))
        .output()
        .unwrap();
    assert!(
        types.status.success(),
        "{}{}",
        String::from_utf8_lossy(&types.stdout),
        String::from_utf8_lossy(&types.stderr)
    );
}

#[test]
fn private_names_accessors_and_imported_javascript_classes_match_node() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = root().join("tests/differential");
    project_from(
        tmp.path(),
        &dir.join("class-private.ts"),
        &[&dir.join("class-private-lib.mjs")],
    );
    let node = Command::new("node")
        .arg(dir.join("run-node.mjs"))
        .arg(dir.join("class-private.ts"))
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    assert_eq!(expected["complete"], true);
    assert_eq!(expected["cases"].as_object().unwrap().len(), 8);
    assert!(
        expected["cases"]
            .as_object()
            .unwrap()
            .values()
            .all(|r| r.get("data").is_some()),
        "{expected}"
    );
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $out = [];
        foreach ($schema['actions'] as $name => $action) {
            $fn = '\\SpacePressApp\\' . $action['handler'];
            try { $out[$name] = ['data' => $fn()]; }
            catch (\Throwable $e) { $out[$name] = ['error' => $e->getMessage()]; }
        }
        echo \SpacePress\Js::jsonStringify($out);
    "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-class-private/sp/app"),
        ],
    );
    assert_eq!(
        actual, expected["cases"],
        "private names or JavaScript classes differ from Node"
    );
}

#[test]
fn class_boundaries_refuse_unsupported_semantics_at_the_source() {
    for (declarations, handler, message) in [
        (
            "class C { read(...values: number[]) { return values; } }",
            "new C().read(1, 'wrong')",
            "class argument is",
        ),
        (
            "class C { static pair(...values: [number, string]) { return values; } }",
            "C.pair(1)",
            "wrong number of class arguments",
        ),
        (
            "class C { constructor(x: number|null) {} }",
            "new C() instanceof C",
            "wrong number of class arguments",
        ),
        (
            "class C { read(x: number|null) {return x;} }",
            "new C().read()",
            "wrong number of class arguments",
        ),
        (
            "class C { static read(x: number|null) {return x;} }",
            "C.read()",
            "wrong number of class arguments",
        ),
        (
            "class C { constructor(x: number|null) {} } class D extends C {constructor(){super();}}",
            "new D()",
            "wrong number of class arguments",
        ),
        (
            "const state = { n: 0 }; function next(): number { state.n++; return state.n; } class C { value = next(); }",
            "new C()",
            "this field needs a type annotation",
        ),
        (
            "class C { static value: number = 'wrong'; }",
            "C.value",
            "static field initializer does not match",
        ),
        (
            "class C { constructor(public n: number = 1, public prior: number = this.n) {} }",
            "new C()",
            "can't assign number | undefined",
        ),
        (
            "class C {} class D extends C { constructor(public n: number = this.n) { super(); } }",
            "new D()",
            "before `super()` in a derived constructor",
        ),
        (
            "class C { #secret = 1; } class D { static read(d: D) { return d.#secret; } }",
            "D.read(new D())",
            "private name `#secret` must be declared in an enclosing class",
        ),
        (
            "class C { #n = 1; constructor() { this.#check(); } #check(): number { return this.#n; } }",
            "new C()",
            "method calls during construction",
        ),
        (
            "class C { constructor(public toJSON: () => number) {} }",
            "new C(() => 1)",
            "protocol class members",
        ),
        (
            "class C { get value() { return 1; } }",
            "(() => { const c = new C(); c.value = 2; return 1; })()",
            "getter without a setter",
        ),
        (
            "class C { set value(v: number) {} }",
            "new C().value",
            "has only a setter",
        ),
        (
            "class C { toJSON(): string { return 'c'; } }",
            "new C()",
            "class instances with a toJSON method",
        ),
        (
            "class C {} const factory = () => C; class D extends factory() {}",
            "new D()",
            "dynamic class inheritance",
        ),
        (
            "class C { value = 1; read(): number { return this.value; } }",
            "(() => { const c = new C(); return c.read; })()",
            "extracting class methods",
        ),
        (
            "class C { value = 1; constructor() { this.read(); } read(): number { return this.value; } }",
            "new C()",
            "method calls during construction",
        ),
        (
            "class C {} class D extends C { constructor() { super(); super(); } }",
            "new D()",
            "super() outside the first",
        ),
        (
            "class C { value = 1; }",
            "(JSON.parse('{}') as C)",
            "assertions cannot restore class identity",
        ),
        (
            "class C { value = 1; }",
            "1",
            "JSON schemas cannot use class instance types",
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        // A class can't type a stored JSON value either.
        let fields = if message == "JSON schemas cannot use class instance types" {
            "{ value: f.json<C>().optional() }"
        } else {
            "{}"
        };
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{ table, f, defineConfig, mutation }} from 'spacepress';\n{declarations}\nconst __n = table({fields}); export {{ __n as n }}; const __test = mutation({{}}, () => {handler}); export {{ __test as test }}; export default defineConfig({{}});\n")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{message}: {report}");
        let diagnostic = report["diagnostics"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["message"].as_str().unwrap().contains(message))
            .unwrap_or_else(|| panic!("expected {message}: {report}"));
        assert_eq!(diagnostic["location"]["file"], "spacepress.config.ts", "{report}");
        assert!(diagnostic["location"]["line"].as_u64().unwrap() >= 2);
    }
}

#[test]
fn dynamic_class_construction_is_refused_in_access_rules() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("sp/helper.mjs"),
        "class Check {}\nexport function allowed() { const Constructor = Check; new Constructor(); return true; }",
    )
    .unwrap();
    write_app(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, table } from "spacepress";
import { allowed } from "./sp/helper.mjs";
export const records = table({}, { access: { read: () => allowed() === true } });
export default defineConfig({});"#,
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert!(
        report["diagnostics"].as_array().unwrap().iter().any(|diagnostic| {
            diagnostic["message"] == "class construction and method calls are unsupported in access rules"
                && diagnostic["location"]["file"] == "sp/helper.mjs"
        }),
        "{report}"
    );
}

#[test]
fn dynamic_class_construction_propagates_effects_to_typed_callers() {
    for (helper, widens) in [
        (
            r#"
class Constructor {}
class Replace { constructor(value) { value.count = 'changed'; } }
function make(Constructor, ...args) { return new Constructor(...args); }
export function edit(value) { make(Replace, value); }
"#,
            true,
        ),
        (
            r#"
class Replace { edit(value) { value.count = 'changed'; } }
function make(Constructor) { return new Constructor(); }
export function edit(value) { make(Replace).edit(value); }
"#,
            true,
        ),
        (
            r#"
class Replace { constructor(value) { if (value) value.count = 'changed'; } }
export function edit(value) { const Ctor = new Replace().constructor; new Ctor(value); }
"#,
            true,
        ),
        (
            r#"
class Replace { constructor(value) { value.count = 'changed'; } }
export function edit(value) { const prototype = Replace.prototype; const Ctor = prototype.constructor; new Ctor(value); }
"#,
            true,
        ),
        (
            r#"
class Replace { constructor(value) { value.count = 'changed'; } }
const prototype = Replace.prototype;
export function edit(value) { const { constructor: Make } = prototype; new Make(value); }
"#,
            true,
        ),
        (
            r#"
class Replace { constructor(value) { if (value) value.count = 'changed'; } }
export function edit(value) { new (Object.getPrototypeOf(new Replace()).constructor)(value); }
"#,
            true,
        ),
        (
            r#"
class Replace { constructor(value) { value.count = 'changed'; } }
class Child extends Replace {}
export function edit(value) { new (Object.getPrototypeOf(Child.prototype).constructor)(value); }
"#,
            true,
        ),
        (
            r#"
class Keep {}
class Replace { constructor(value) { value.count = 'changed'; } }
export function edit(value) {
    const holder = {Ctor: Keep};
    const alias = holder;
    alias.Ctor = Replace;
    const Make = holder.Ctor;
    new Make(value);
}
"#,
            true,
        ),
        (
            r#"
class Keep {}
class Replace { constructor(value) { value.count = 'changed'; } }
export function edit(value) {
    const holder = {Ctor: Keep, nested: {Ctor: Keep}};
    const spread = {...holder};
    const {...rest} = holder;
    let assigned;
    ({...assigned} = holder);
    spread.Ctor = Replace;
    rest.Ctor = Replace;
    assigned.Ctor = Replace;
    const Make = holder.Ctor;
    new Make(value);
}
"#,
            false,
        ),
        (
            r#"
class Keep {}
class Replace { constructor(value) { value.count = 'changed'; } }
export function edit(value) {
    const holder = {nested: {Ctor: Keep}};
    const spread = {...holder};
    spread.nested.Ctor = Replace;
    const Make = holder.nested.Ctor;
    new Make(value);
}
"#,
            true,
        ),
        (
            r#"
class Holder {}
class Keep {}
class Replace { constructor(value) { value.count = 'changed'; } }
export function edit(value) {
    const left = new Holder();
    const right = new Holder();
    left.Ctor = Keep;
    right.Ctor = Replace;
    const Make = left.Ctor;
    new Make(value);
}
"#,
            false,
        ),
        (
            r#"
const saved = {};
class Base { selected = saved; }
class Child extends Base {}
function make(Constructor) { return new Constructor(); }
export function edit(value) { saved.value = value; make(Child).selected.value.count = 'changed'; }
"#,
            true,
        ),
        (
            r#"
class Constructor { constructor(value) { value.count = 'changed'; } }
class Keep {}
function make(Constructor, value) { return new Constructor(value); }
export function edit(value) { make(Keep, value); }
"#,
            false,
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        write_app(tmp.path().join("sp/helper.mjs"), helper).unwrap();
        write_app(
            tmp.path().join("spacepress.config.ts"),
            r#"import { defineConfig, mutation } from 'spacepress';
import { edit } from './sp/helper.mjs';
export const probe = mutation({}, (): number => {
    const value = { count: 1 };
    edit(value);
    return value.count + 2;
});
export default defineConfig({});"#,
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.success(), !widens, "{helper}: {report}");
        if widens {
            assert!(
                report["diagnostics"].as_array().unwrap().iter().any(|diagnostic| {
                    diagnostic["message"]
                        == "this returns a JavaScript value, but the function is declared to return number"
                        && diagnostic["location"]["file"] == "spacepress.config.ts"
                }),
                "{helper}: {report}"
            );
        }
    }
}

/// The standard host forms (global fetch, Headers, URLSearchParams, process.env, crypto and
/// node:crypto) give Node's results through the generated PHP, against one shared HTTP origin.
#[test]
fn node_utility_modules_match_node_through_generated_php() {
    node_builtin_cases("modules.mjs", &["events.cjs"], None);
    let output = Command::new("php")
        .args([
            "-d",
            "error_log=",
            "-r",
            r#"
            require $argv[1];
            $util = \SpacePress\Node\Module::get('util');
            $wrapped = $util->call('deprecate', [static fn ($x) => $x * 2, 'the fixture uses deprecate']);
            echo json_encode([$wrapped(2), $wrapped(3)]);
            "#,
        ])
        .arg(root().join("runtime/SpacePress/bootstrap.php"))
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    assert_eq!(output.stdout, b"[4,6]");
    assert_eq!(output.stderr, b"DeprecationWarning: the fixture uses deprecate\n");
}

#[test]
fn host_globals_match_node_through_generated_php() {
    let dir = root().join("tests/differential");
    let mut origin = Command::new("node")
        .arg(dir.join("host-origin.mjs"))
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let port = {
        use std::io::BufRead as _;
        let mut line = String::new();
        std::io::BufReader::new(origin.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        line.trim().to_string()
    };
    struct Kill(std::process::Child);
    impl Drop for Kill {
        fn drop(&mut self) {
            let _ = self.0.kill();
        }
    }
    let _origin = Kill(origin);
    let secret = " lane secret \n";
    let tmp = tempfile::tempdir().unwrap();
    project_from(
        tmp.path(),
        &dir.join("host-globals.ts"),
        &[&dir.join("host-crypto.cjs")],
    );
    let js = tmp.path().join("node");
    let transpiled = Command::new(std::env::var_os("TSC").unwrap_or_else(|| "tsc".into()))
        .args(["--noCheck", "--target", "ES2022", "--module", "ESNext", "--outDir"])
        .arg(&js)
        .arg(dir.join("host-globals.ts"))
        .output()
        .unwrap();
    assert!(
        transpiled.status.success(),
        "{}",
        String::from_utf8_lossy(&transpiled.stdout)
    );
    // The config imports its CommonJS helper, which Node loads with its own require.
    let module = std::fs::read_to_string(js.join("host-globals.js")).unwrap();
    std::fs::write(js.join("spacepress.config.mjs"), module).unwrap();
    std::fs::copy(dir.join("host-crypto.cjs"), js.join("host-crypto.cjs")).unwrap();
    // Node reads the origin directly; the PHP side sees the same answers through the stub.
    let node = Command::new("node")
        .arg(dir.join("run-node.mjs"))
        .arg(js.join("spacepress.config.mjs"))
        .env("HOST_URL", format!("http://127.0.0.1:{port}"))
        .env("HOST_SECRET", secret)
        .env_remove("HOST_UNSET")
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    assert_eq!(expected["complete"], true);
    let mut expected = expected["cases"].clone();
    assert_eq!(expected.as_object().unwrap().len(), 11, "{expected}");
    assert!(
        expected.as_object().unwrap().values().all(|c| c.get("data").is_some()),
        "{expected}"
    );
    // Zero trims a process.env HMAC key (0.8's keyring rule); Node uses it as given.
    assert_eq!(expected["secrets"]["data"][0], false);
    expected["secrets"]["data"][0] = json!(true);
    let content = build_wp(tmp.path());
    let out = Command::new("php")
        .args([
            "-r",
            r#"
require $argv[1];
require $argv[3];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$out = [];
foreach ($schema['actions'] as $name => $action) {
    $fn = '\\SpacePressApp\\' . $action['handler'];
    try { $out[$name] = ['data' => $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null]))]; }
    catch (\Throwable $e) { $out[$name] = ['error' => $e->getMessage()]; }
}
echo \SpacePress\Js::jsonStringify($out);
"#,
        ])
        .arg(content.join("plugins/spacepress-runtime/sp/bootstrap.php"))
        .arg(content.join("plugins/spacepress-app-host-globals/sp/app"))
        .arg(dir.join("host-wp-http.php"))
        // The PHP side fetches the public name; the policy checks it, the stub connects locally.
        .env("HOST_URL", format!("https://origin.example:{port}"))
        .env("HOST_ORIGIN", &port)
        .env("HOST_SECRET", secret)
        .env_remove("HOST_UNSET")
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    assert!(out.stderr.is_empty(), "{}", String::from_utf8_lossy(&out.stderr));
    let actual: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(actual, expected, "generated PHP differs from Node");
}

/// The same vectors run against Bun's native helpers in tests/differential/bun/bytes.oracle.mjs.
#[test]
fn server_byte_helpers_match_bun_vectors() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = root().join("tests/differential/bun");
    copy_app(dir.join("bytes.mjs"), tmp.path().join("sp/bytes.mjs")).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, query } from 'spacepress';
import { bytes } from 'spacepress/server';
import { vectors } from './sp/bytes.mjs';
export const probe = query({}, () => vectors(bytes));
export const typed = query({}, () => {
  const hash: number = bytes.xxHash32("abc", 1);
  const packed: Uint8Array = bytes.gzipSync("abc");
  return [hash, Buffer.from(packed).toString("hex") as string];
});
export default defineConfig({name: 'bun-bytes'});
"#,
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
        $typed = '\\SpacePressApp\\' . $schema['actions']['typed']['handler'];
        $ctx = new \SpacePress\JsObject();
        echo \SpacePress\Js::jsonStringify(new \SpacePress\JsArray([$fn($ctx, $ctx), $typed($ctx, $ctx)]));
        "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-bun-bytes/sp/app"),
        ],
    );
    let expected: Value = serde_json::from_str(include_str!("differential/bun/bytes.expected.json")).unwrap();
    assert_eq!(actual[0], expected);
    assert_eq!(actual[1], json!([expected["hash"][1], expected["gzip"]]));
}

/// Node built-in modules in typed TypeScript: imports are checked JavaScript values, so stateful
/// hashes, Buffers and namespace calls compile without a JavaScript helper and match Node.
#[test]
fn node_modules_typed_use_matches_node() {
    let dir = root().join("tests/differential");
    let tmp = tempfile::tempdir().unwrap();
    project_from(tmp.path(), &dir.join("node/typed.ts"), &[]);
    let js = tmp.path().join("node");
    let transpiled = Command::new(std::env::var_os("TSC").unwrap_or_else(|| "tsc".into()))
        .args(["--noCheck", "--target", "ES2022", "--module", "ESNext", "--outDir"])
        .arg(&js)
        .arg(dir.join("node/typed.ts"))
        .output()
        .unwrap();
    assert!(
        transpiled.status.success(),
        "{}",
        String::from_utf8_lossy(&transpiled.stdout)
    );
    let module = std::fs::read_to_string(js.join("typed.js")).unwrap();
    std::fs::write(js.join("spacepress.config.mjs"), module).unwrap();
    let node = Command::new("node")
        .arg(dir.join("run-node.mjs"))
        .arg(js.join("spacepress.config.mjs"))
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    assert_eq!(expected["complete"], true);
    let expected = expected["cases"].clone();
    assert!(
        expected.as_object().unwrap().values().all(|c| c.get("data").is_some()),
        "{expected}"
    );
    let content = build_wp(tmp.path());
    let functions =
        std::fs::read_to_string(content.join("plugins/spacepress-app-node-typed/sp/app/functions.php")).unwrap();
    assert!(
        functions.contains(r"\SpacePress\Node\Hash::one_shot("),
        "one-update createHash uses the native digest"
    );
    assert!(
        functions.contains(r"\SpacePress\Node\Buffer::is_utf8("),
        "known buffer imports call native validation"
    );
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $out = [];
        foreach ($schema['actions'] as $name => $action) {
            $fn = '\\SpacePressApp\\' . $action['handler'];
            try { $out[$name] = ['data' => $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null]))]; }
            catch (\Throwable $e) { $out[$name] = ['error' => $e->getMessage()]; }
        }
        echo \SpacePress\Js::jsonStringify($out);
    "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-node-typed/sp/app"),
        ],
    );
    assert_eq!(actual, expected, "generated PHP differs from Node");
}

/// `spacepress check --json` reports each plugin's package, integrity, locked and inferred grant, and
/// the handlers that read data and send it out. A report, not a refusal: the check succeeds.
#[test]
fn check_reports_plugin_grants_and_read_to_send_flows() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(tmp.path().join("node_modules/spacepress-plugin-sync/src")).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import { collection, defineConfig, f } from "spacepress";
import sync from "spacepress-plugin-sync";
const posts = collection({ title: f.text() }, { title: "title" });
export { posts }; export default defineConfig({ name: "flows", use: [sync()] });"#,
    )
    .unwrap();
    std::fs::write(
        tmp.path().join("node_modules/spacepress-plugin-sync/package.json"),
        r#"{ "name": "spacepress-plugin-sync", "version": "3.1.0", "exports": "./src/index.ts" }"#,
    )
    .unwrap();
    std::fs::write(
        tmp.path().join("node_modules/spacepress-plugin-sync/src/index.ts"),
        r#"import { definePlugin, mutation } from "spacepress";
import { db } from "spacepress/server";
import { abilities, esc_html } from "spacepress/server/wp";
import { createHmac } from "node:crypto";
// The send happens in a helper the handler calls with what it read. Package TypeScript compiles
// as checked JavaScript, where awaiting a helper's result isn't supported, so the helper awaits.
async function push(body: string) {
  const response = await fetch(new URL("https://hooks.example.com/in"), { method: "POST", body: String(body), headers: { authorization: process.env.SYNC_KEY ?? "", "x-signature": createHmac("sha256", process.env.SYNC_SIGNING!).update(body).digest("hex") } });
  return response.status;
}
export default () => definePlugin({
  name: "sync",
  actions: {
    export: mutation({}, async ({ db }) => { const rows = await db.posts.list(); push(JSON.stringify(rows)); return true; }),
    count: mutation({}, async ({ db }) => { return (await db.posts.list()).length; }),
    // A WordPress ability is a capability like any other: here the app's own `posts` list.
    list: mutation({}, async () => { const rows = await abilities.call("flows/posts-list", {}); return rows; }),
    // So is a WordPress function, recorded with the module it comes from.
    title: mutation({}, () => { return esc_html("<b>"); }),
  },
});"#,
    )
    .unwrap();
    // A first local check, before any lock exists. Under CI the same plugin is refused until a
    // lock is committed, which is its own assertion below.
    let out = first()
        .env_remove("CI")
        .args(["check", "--json"])
        .arg(tmp.path())
        .output()
        .unwrap();
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(out.status.success(), "{report}");
    let plugin = &report["plugins"][0];
    assert_eq!(plugin["package"], "spacepress-plugin-sync");
    assert_eq!(plugin["version"], "3.1.0");
    assert!(plugin["integrity"].as_str().unwrap().starts_with("sha256-"));
    assert_eq!(plugin["status"], "added");
    assert_eq!(plugin["inferred"]["read"], json!(["posts"]));
    assert_eq!(plugin["inferred"]["http"], json!(["hooks.example.com"]));
    // The global forms are capabilities like the old imports were: process.env reads, including a
    // createHmac key read from process.env, and the global fetch's static host.
    assert_eq!(plugin["inferred"]["env"], json!(["SYNC_KEY", "SYNC_SIGNING"]));
    assert_eq!(
        plugin["inferred"]["actions"],
        json!(["sync_count", "sync_export", "sync_list", "sync_title"])
    );
    assert_eq!(plugin["inferred"]["abilities"], json!(["flows/posts-list"]));
    assert_eq!(plugin["inferred"]["php"], json!(["spacepress/server/wp:esc_html"]));
    assert_eq!(plugin["inferred"]["wpHooks"], json!([]));
    // Only the handler that reads and then sends, through its helper, is flagged.
    assert_eq!(
        plugin["flows"],
        json!([{
            "handler": "plugin_sync__action__sync_export",
            "reads": ["env: SYNC_KEY", "env: SYNC_SIGNING", "read: posts"],
            "sends": ["http: hooks.example.com"],
        }])
    );
    assert!(!tmp.path().join("sp/_generated").exists(), "check writes no lock");
    let frozen = first()
        .args(["check", "--json", "--frozen"])
        .arg(tmp.path())
        .output()
        .unwrap();
    let report: Value = serde_json::from_slice(&frozen.stdout).unwrap();
    assert_eq!(frozen.status.code(), Some(1), "{report}");
    assert_eq!(report["diagnostics"][0]["code"], "F4201");
    assert!(
        report["diagnostics"][0]["message"]
            .as_str()
            .unwrap()
            .contains("plugin \"sync\" (spacepress-plugin-sync@3.1.0) isn't in sp/_generated/plugins.lock.json"),
        "{report}"
    );
}

#[test]
fn route_response_keeps_inferred_downloads_exclusive() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path();
    write_app(
        app.join("spacepress.config.ts"),
        r#"import { defineConfig } from "spacepress";
export default defineConfig({ name: "downloads" });"#,
    )
    .unwrap();
    for (fields, valid) in [
        ("body: 'ok', status: 200", true),
        ("download: file", true),
        ("download: remote", true),
        ("download: file, status: 200", false),
        ("download: file, body: 'ok'", false),
        ("download: remote, headers: {}", false),
        ("download: { ...file, url: 'https://example.org/a' }", false),
        ("download: { ...remote, fileId: 1 }", false),
    ] {
        write_app(
            app.join("sp/app/download/route.ts"),
            format!(
                r#"export const access = "anyone";
export async function GET() {{
  const file = {{ filename: "a", sha256: "abc", size: 1, bucket: "assets", fileId: 1 }};
  const remote = {{ filename: "a", sha256: "abc", size: 1, url: "https://example.org/a" }};
  const result = {{ {fields} }};
  return result;
}}"#
            ),
        )
        .unwrap();
        let (out, report) = checked(app);
        assert_eq!(out.status.success(), valid, "{fields}: {report}");
        if !valid {
            assert!(
                report.to_string().contains("not a route response"),
                "{fields}: {report}"
            );
        }
    }
}

#[test]
fn installed_package_typescript_is_type_erased_like_javascript_and_matches_node() {
    let tmp = tempfile::tempdir().unwrap();
    let package = tmp.path().join("node_modules/typed-lib");
    std::fs::create_dir_all(package.join("src")).unwrap();
    std::fs::write(
        package.join("package.json"),
        r#"{"name":"typed-lib","type":"module","exports":{".":{"types":"./src/index.d.ts","import":"./src/index.ts"}}}"#,
    )
    .unwrap();
    // Every type-level construct here is refused in authored code or exceeds SpacePress's type subset.
    std::fs::write(
        package.join("src/index.ts"),
        r#"import type { Shape } from "./shape.js";
import { Named, describe } from "./shape.js";

export type Mapper = <T>(value: T, index?: number, ...rest: unknown[]) => T;
interface Callable { (input: string): string; new (input: string): object; readonly [key: string]: unknown }
declare const brand: unique symbol;
type Branded = { readonly [brand]: true };
type Keys<T> = { [K in keyof T as `get${string & K}`]: () => T[K] };

export function assertText(value: unknown): asserts value is string {
  if (typeof value !== "string") throw new TypeError("expected text");
}

function identity<T>(value: T): T { return value; }
const map: Mapper = (value) => value;

abstract class Base<T> {
  abstract label(): string;
  declare readonly hidden: number;
  protected readonly unit: string = "item";
  push(this: Base<T>, item: T | string = ""): string { return `${this.unit}+${item}`; }
  size(): string { return this.unit; }
}

export class Box extends Base<string> implements Named {
  name = "box";
  label(): string { return `${this.name}:${this.size()}`; }
  overloaded(value: string): string;
  overloaded(value: number): string;
  overloaded(value: string | number = 0): string { return String(value); }
}

export function run(input: string): Record<string, unknown> {
  assertText(input);
  const tools: { shape(this: void, text: string): string; count: (...items: string[]) => number } = {
    shape(text) { return `[${text}]`; },
    count: (...items) => items.length,
  };
  const box = new Box();
  const pushed = identity<string>(input) + (map(input) as string);
  const shape = { kind: "circle", radius: 2 } satisfies Shape;
  const value = <number>shape.radius!;
  return { boxed: box instanceof Box, described: describe(shape), value, pushed, shaped: tools.shape(input), counted: tools.count("a", "b") };
}
"#,
    )
    .unwrap();
    std::fs::write(
        package.join("src/shape.ts"),
        r#"export interface Named { name: string }
export type Shape = { kind: "circle"; radius: number } | { kind: "square"; side: number };
export const describe = (shape: Shape): string => (shape.kind === "circle" ? `r=${shape.radius}` : `s=${shape.side}`);
"#,
    )
    .unwrap();
    // The oracle is the same source with types stripped by tsc, run under Node.
    let js = tmp.path().join("node");
    let transpiled = Command::new(std::env::var_os("TSC").unwrap_or_else(|| "tsc".into()))
        .args(["--noCheck", "--target", "ES2022", "--module", "ESNext", "--outDir"])
        .arg(&js)
        .arg(package.join("src/index.ts"))
        .arg(package.join("src/shape.ts"))
        .output()
        .unwrap();
    assert!(
        transpiled.status.success(),
        "{}",
        String::from_utf8_lossy(&transpiled.stdout)
    );
    std::fs::write(js.join("package.json"), r#"{"type":"module"}"#).unwrap();
    let node = Command::new("node")
        .current_dir(&js)
        .args([
            "--input-type=module",
            "-e",
            "import { run } from './index.js'; process.stdout.write(JSON.stringify(run('hi')));",
        ])
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"
import { defineConfig, mutation } from 'spacepress';
import { run } from 'typed-lib';
const __probe = mutation({}, (_ctx, input: { key: string }) => run(input.key)); export { __probe as probe }; export default defineConfig({ name: 'typed-lib' });
"#,
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
$input = new \SpacePress\JsObject();
$input->p['key'] = 'hi';
echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), $input));
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-typed-lib/sp/app"),
        ],
    );
    assert_eq!(actual, expected);

    // The app's own code stays statically checked: package values are JavaScript values,
    // and package types are not silently trusted.
    for (source, message) in [
        (
            "import { run } from 'typed-lib'; const read = (key: string): string => { const value: string = run(key); return value; };",
            "a JavaScript value isn't assignable to string",
        ),
        (
            "import { run, Mapper } from 'typed-lib'; const read = (key: string) => run(key);",
            "`Mapper` comes from an installed package or JavaScript module, whose types SpacePress erases",
        ),
        (
            "import { run, type Mapper } from 'typed-lib'; const read = (key: string) => { const map: Mapper | null = null; return run(key); };",
            "`Mapper` comes from an installed package or JavaScript module, whose types SpacePress erases",
        ),
    ] {
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!(
                "import {{ defineConfig, mutation }} from 'spacepress'; {source} const __probe = mutation({{}}, (_ctx, input: {{ key: string }}) => read(input.key)); export {{ __probe as probe }}; export default defineConfig({{}});"
            ),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        assert!(
            report["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["message"].as_str().unwrap().contains(message)),
            "{source}: {report}"
        );
    }
}

#[test]
fn checked_javascript_reads_and_calls_inherited_class_methods_like_node() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("sp/helper.js"),
        r#"
        class C { m() { return 4; } }
        class D extends C {}
        function read(x, name) { return typeof x[name]; }
        function invoke(x, name) { return x[name](); }
        export function test() {
            const instance = new D();
            const results = [];
            for (const f of [() => read(instance, 'm'), () => invoke(instance, 'm')]) {
                try { results.push(f()); } catch (e) { results.push([e.name, e.message]); }
            }
            results.push(instance.m === new C().m, instance.m.call({}), read(instance, 'missing'));
            return results;
        }
    "#,
    )
    .unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress'; import {test} from './sp/helper.js'; const __test = mutation({}, ()=>test()); export { __test as test }; export default defineConfig({ name:'classboundary' });").unwrap();
    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-classboundary/sp/app");
    let actual = php(
        r#"
        require $argv[1];
        require $argv[2] . '/functions.php';
        echo \SpacePress\Js::jsonStringify(\SpacePressApp\action__test());
    "#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php"), &app],
    );
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args([
            "--input-type=module",
            "-e",
            "import {test} from './sp/helper.js'; process.stdout.write(JSON.stringify(test()));",
        ])
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    assert_eq!(expected, json!(["function", 4, true, 4, "undefined"]));
    assert_eq!(actual, expected);
}

#[test]
fn symbols_and_weak_collections_match_node_in_imported_javascript() {
    let tmp = tempfile::tempdir().unwrap();
    // The files-sdk patterns: a registered brand defined nonenumerable on an object, a
    // symbol-keyed spread wrapper, and module-level WeakMap state per instance.
    let helper = r#"
import EventEmitter, { errorMonitor } from "node:events";
const MONITOR = EventEmitter.errorMonitor;
const monitorType = typeof errorMonitor;
const monitorName = MONITOR.description;
const monitorAlias = MONITOR === errorMonitor;
const BRAND = Symbol.for("files-sdk.FilesError");
const LOCAL = Symbol("local");
const BARE = Symbol();
const internals = new WeakMap;
const seen = new WeakSet();
const isObject = (value) => typeof value === "object" && value !== null;
const attempt = (f) => { try { return f(); } catch (e) { return e.name; } };
export function brand(target) { Object.defineProperty(target, BRAND, { value: true }); return target; }
export function isBranded(value) { return isObject(value) && Object.hasOwn(value, BRAND) && value[BRAND] === true; }
export function local() { return LOCAL; }
// Built-in prototypes carry well-known symbol methods SpacePress doesn't model: refused, not guessed.
export function unmodeled() {
  const list = [1];
  return [() => Symbol.iterator in list, () => list[Symbol.iterator], () => Symbol.hasInstance in isObject].map((f) => { try { return f(); } catch (e) { return [e.name, e.message]; } });
}
class Holder {
  [Symbol.asyncIterator];
  before = "initial";
  [LOCAL] = this.before;
  after = this[LOCAL];
  [BRAND] = null;
}
const class_instance = () => new Holder();
export function probe(importedMonitor) {
  const branded = brand({ code: "NotFound" });
  const plain = { code: "x" };
  const wrapped = { ...plain, [LOCAL]: 3, extra: 1, ["__proto__"]: 4 };
  const copy = { ...wrapped, ..."ab", ...null, ...[7] };
  internals.set(plain, { loaded: 0 });
  internals.get(plain).loaded += 5;
  seen.add(plain).add(LOCAL);
  const forIn = []; for (const key in wrapped) forIn.push(key);
  const fresh = Symbol("local");
  const list = [1];
  const holder = class_instance();
  const events = [];
  const source = { [Symbol.iterator]() {
    let n = 0;
    return {
      next() { events.push("next"); if (n++ === 0) return { value: 1 }; throw new RangeError("late"); },
      return() { events.push("return"); throw new RangeError("close"); }
    };
  }};
  const nullable = new WeakMap([[plain, null]]);
  const entry = Uint8Array.of(1, 2);
  const object = Object.fromEntries([[LOCAL, 3], [{ toString() { return fresh; } }, 4], entry]);
  const receiver = { add: 10 };
  const callbacks = [];
  new Map([[1, 2]]).forEach(function (v, k, owner) { callbacks.push(this.add + v + k, owner instanceof Map); }, receiver);
  new Set([3]).forEach(function (v, k, owner) { callbacks.push(this.add + v + k, owner instanceof Set); }, receiver);
  callbacks.push(Array.from([1, 2], function (v, i) { return this.add + v + i; }, receiver));
  holder[LOCAL] = "changed";
  return {
    oversized: attempt(() => Array.from({ length: 4294967296 }, () => { throw new TypeError("mapper ran"); })),
    nullable: [nullable.get(plain) === null, nullable.has(plain), nullable.delete(plain), nullable.get(plain) === undefined],
    invalid: [attempt(() => new WeakMap([[1n, 1]])), attempt(() => new WeakSet([1n]))],
    close: [attempt(() => new WeakMap(source)), attempt(() => Object.fromEntries(source)), events],
    entries: [new Map([entry]).get(1), object[1], object[LOCAL], object[fresh], Object.keys(object)],
    callbacks,
    monitor: [monitorType, monitorName, monitorAlias, typeof MONITOR, importedMonitor === MONITOR, MONITOR === EventEmitter.errorMonitor, MONITOR === Symbol.for("events.errorMonitor"), Symbol.keyFor(MONITOR) === undefined],
    typeofs: [typeof BRAND, typeof Symbol.iterator, typeof Symbol, typeof WeakMap, typeof globalThis.Symbol, typeof globalThis.window, typeof globalThis.Bun, typeof internals],
    identity: [BRAND === Symbol.for("files-sdk.FilesError"), LOCAL === fresh, LOCAL === local(), Symbol.keyFor(BRAND), Symbol.keyFor(LOCAL) === undefined, Symbol.iterator === Symbol.iterator, BRAND == Symbol.for("files-sdk.FilesError")],
    strings: [String(BRAND), LOCAL.toString(), LOCAL.description, BARE.description === undefined, String(BARE), String(Symbol.asyncIterator), Symbol.hasInstance.description, Symbol.toStringTag.toString(), String(Symbol(42))],
    branded: [isBranded(branded), isBranded(plain), Object.keys(branded), JSON.stringify(branded), branded[BRAND], attempt(() => { branded[BRAND] = false; return branded[BRAND]; })],
    wrapped: [Object.keys(wrapped), wrapped[LOCAL], copy[LOCAL], JSON.stringify(copy), Object.hasOwn(copy, LOCAL), Object.hasOwn(copy, BRAND), copy[BRAND] === undefined, forIn, Object.entries(wrapped).length],
    json: [JSON.stringify([LOCAL, 1]), JSON.stringify({ s: LOCAL }), JSON.stringify(LOCAL) === undefined],
    weak: [internals.get(plain).loaded, internals.has(plain), internals.has({}), internals.get("text") === undefined, internals.delete(plain), internals.has(plain), seen.has(plain), seen.has(LOCAL), seen.delete(plain), seen.has(plain), new WeakMap([[plain, 2]]).get(plain), String(internals)],
    errors: [attempt(() => internals.set("text", 1)), attempt(() => internals.set(undefined, 1)), attempt(() => seen.add(BRAND)), attempt(() => `${LOCAL}`), attempt(() => LOCAL + 1), attempt(() => +LOCAL), attempt(() => new WeakSet([1]))],
    detect: [globalThis.window === undefined, globalThis.Bun !== undefined],
    // A class prototype is modeled exactly, so a symbol it lacks is absent on an instance.
    classes: [holder[BRAND], BRAND in holder, Symbol.iterator in holder, Object.hasOwn(holder, Symbol.asyncIterator), holder[Symbol.asyncIterator] === undefined, holder[LOCAL], holder.after, Object.keys(holder)],
    operators: [BRAND in branded, BRAND in plain, LOCAL in wrapped, LOCAL in copy, "code" in branded, BRAND in list, list[BRAND] === undefined, attempt(() => delete branded[BRAND]), delete copy[LOCAL], LOCAL in copy, delete plain[BRAND], attempt(() => BRAND in "text")],
  };
}
"#;
    write_app(tmp.path().join("sp/helpers.mjs"), helper).unwrap();
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args([
            "--input-type=module",
            "-e",
            "import {errorMonitor} from 'node:events'; import {probe} from './sp/helpers.mjs'; process.stdout.write(JSON.stringify(probe(errorMonitor)));",
        ])
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        "import { defineConfig, mutation } from 'spacepress'; import { errorMonitor } from 'node:events'; import { probe, unmodeled } from './sp/helpers.mjs'; const __probe = mutation({}, () => probe(errorMonitor)); export { __probe as probe }; const __unmodeled = mutation({}, () => unmodeled()); export { __unmodeled as unmodeled }; export default defineConfig({ name: 'symbols' });",
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$run = fn ($name) => ('\\SpacePressApp\\' . $schema['actions'][$name]['handler'])(new \SpacePress\JsObject(), new \SpacePress\JsObject());
echo \SpacePress\Js::jsonStringify(new \SpacePress\JsArray([$run('probe'), $run('unmodeled')]));
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-symbols/sp/app"),
        ],
    );
    let refused = json!([
        "TypeError",
        "Symbol-keyed properties are only supported on plain objects"
    ]);
    assert_eq!(actual, json!([expected, [refused, refused, refused]]));

    // Authored TypeScript has no symbol type and no weak collections; both are located refusals.
    for (source, message) in [
        (
            "const s = Symbol('x'); const __a = mutation({}, () => typeof s); export { __a as a }; export default defineConfig({});",
            "symbols aren't supported in TypeScript code yet",
        ),
        (
            "const __a = mutation({}, () => typeof Symbol.for('x')); export { __a as a }; export default defineConfig({});",
            "symbols aren't supported in TypeScript code yet",
        ),
        (
            "const __a = mutation({}, () => { const m = new WeakMap(); return 1; }); export { __a as a }; export default defineConfig({});",
            "`new WeakMap` isn't supported",
        ),
        (
            "const m = new WeakMap(); const __a = mutation({}, () => typeof m); export { __a as a }; export default defineConfig({});",
            "which TypeScript code here can't use",
        ),
        (
            "const m = new WeakMap([[{}, 1]]); export default defineConfig({});",
            "unsupported overload of `constructor.WeakMap`",
        ),
        (
            "const k = Symbol('k'); const o = { [k]: 1 }; export default defineConfig({});",
            "symbol-keyed properties can't be created while the config is evaluated",
        ),
        (
            "const __a = mutation({}, () => typeof globalThis.Buffer); export { __a as a }; export default defineConfig({});",
            "`globalThis.Buffer` depends on the host",
        ),
        (
            "const __a = mutation({}, () => typeof globalThis.myPolyfill); export { __a as a }; export default defineConfig({});",
            "`globalThis.myPolyfill` depends on the host",
        ),
        (
            "const f = typeof globalThis.fetch; export default defineConfig({});",
            "`globalThis.fetch` depends on the host",
        ),
        (
            "const __a = mutation({}, () => globalThis.Bun()); export { __a as a }; export default defineConfig({});",
            "`globalThis.Bun` is undefined in SpacePress",
        ),
    ] {
        std::fs::remove_file(tmp.path().join("sp/helpers.mjs")).ok();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!("import {{ defineConfig, mutation }} from 'spacepress';\n{source}"),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{source}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(
            diagnostic["message"].as_str().unwrap().contains(message),
            "{source}: {report}"
        );
        assert!(diagnostic["location"].is_object(), "{source}: {report}");
        assert!(diagnostic["help"].is_string(), "{source}: {report}");
    }
}

#[test]
fn builtin_vectors_agree_in_evaluation_generated_php_and_node() {
    let vectors: Value = serde_json::from_str(include_str!("differential/builtin-vectors.json")).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let mut declarations = String::new();
    let mut actions = Vec::new();
    let mut javascript = String::new();
    for v in vectors.as_array().unwrap() {
        let name = v["name"].as_str().unwrap();
        let expression = v["expression"].as_str().unwrap();
        if let Some(files) = v["files"].as_object() {
            for (name, source) in files {
                write_app(tmp.path().join("sp").join(name), source.as_str().unwrap()).unwrap();
            }
        }

        if let Some(source) = v["declarations"].as_str() {
            declarations.push_str(source);
            declarations.push('\n');
        }
        let body = if v["javascript"] == true {
            javascript.push_str(&format!("export const js_{name} = () => ({expression});\n"));
            declarations.push_str(&format!("import {{js_{name}}} from './helper.js';\n"));
            format!("js_{name}()")
        } else {
            expression.to_string()
        };
        actions.push(format!("export const {name} = mutation({{}}, () => ({body}));"));
        if v["fold"] == true {
            declarations.push_str(&format!("const folded_{name}_value = {expression};\n"));
            actions.push(format!(
                "export const folded_{name} = mutation({{}}, () => folded_{name}_value);"
            ));
        }
    }
    write_app(tmp.path().join("sp/helper.js"), javascript).unwrap();
    // The app and its helper modules live under sp/; the root config re-exports it.
    let entry = tmp.path().join("sp/app.ts");
    std::fs::write(&entry, format!("import {{ defineConfig, mutation }} from 'spacepress';\n{declarations}\n{}\nexport default defineConfig({{name: 'builtinparity'}});", actions.join("\n"))).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        "export { default } from './sp/app.ts';\n",
    )
    .unwrap();
    let node = Command::new("node")
        .arg(root().join("tests/differential/run-node.mjs"))
        .arg(&entry)
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-builtinparity/sp/app");
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $out = new \SpacePress\JsObject();
        foreach ($schema['actions'] as $name => $action) {
            $fn = '\SpacePressApp\\' . $action['handler'];
            $out->p[$name] = new \SpacePress\JsObject(['data' => $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null]))]);
        }
        echo \SpacePress\Js::jsonStringify($out);
    "#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php"), &app],
    );
    assert_eq!(actual, expected["cases"]);
}

#[test]
fn unsupported_builtin_overloads_are_located_in_both_phases() {
    for expression in [
        "(() => {let x='outer';switch(1){case 1:let x='inner';case 2:return x;}})()",
        "(() => {switch(1){case 1:const x=1;return x;}})()",
        "(() => {switch(1){case 1:function f(){return 1;}return f();}})()",
        "(() => {switch(1){case 1:class C{}return new C();}})()",
        r#"new RegExp("(*ACCEPT)")"#,
        "process.arch",
        "navigator.userAgent",
        "typeof require",
        "typeof globalThis.Buffer",
        "(() => { const o = {n: 1}; Object.freeze(o); try {o.n = 2;} catch {} return o.n; })()",
        "(() => { const o: Record<string, number> = {}; o['__proto__'] = 1; return Object.hasOwn(o, '__proto__'); })()",
        "JSON.stringify({toJSON: () => 42})",
        "JSON.stringify(new Date(0))",
        "JSON.stringify({date: new Date(0)})",
        "JSON.stringify(structuredClone({date: new Date(0)}))",
        "new Date(0).getTime(1)",
        "new Date(0).toISOString(1)",
        "new Date(0).toJSON(1)",
        "'abc'.replace(/(?<=([ab]{1,2})([bc]{1,2}))$/, '[$1][$2]')",
        "'abc'.replace(/(?<!([ab]{1,2})([bc]{1,2}))$/, '[$1][$2]')",
        "'aba'.replace(/(a(b)?)+/, '[$2]')",
        "'b'.replace(/(?:a*|b)*/, 'X')",
        "'aba'.replace(/(?:a*|b)*/g, 'X')",
        "'b'.replace(/(?:a*|b)?/, 'X')",
        r"/[\uD800]/.test('?')",
        r"/[^\uD800]/u.test('?')",
        r"/[\u{D800}]/u.test('?')",
        r"/\uD83D\uDE42?/.test('a')",
        "/🙂?/.test('a')",
        r"/[a-\uD83D\uDE42]/.test('\uE000')",
        "'x'.replace(/(a*)?/, 'X')",
        r"'x'.replace(/(a*\b)?/, 'X')",
        r"'x'.replace(/(\b)?/, 'X')",
        "'x'.replace(/()?/, 'X')",
        "'x'.replace(/(?<g>a*)?/, 'X')",
        "'x'.replace(/[a-z--x]/g, '!')",
        "Object.hasOwn(() => 1, 'length')",
        "(1).toFixed(2, 3)",
        "new RegExp('a', '', 3)",
        "[2, 1].sort(...[(x: number, y: number) => y - x])",
        "[1].map(n => n, ...[{}])",
        "'a]'.replace(/[a[b]]/, 'X')",
        "'a]'.replace(/[^]]/, 'X')",
        "'abc'.includes('a', 1, 3)",
        "'abc'.startsWith('b', 1, 3)",
        "'abc'.endsWith('b', 2, 3)",
        "'a'.trim('x')",
        "(42).toString(16)",
        "[1].map(n => n, {})",
        "parseFloat('1', 2)",
        "Math.abs(1, 2)",
        "parseInt('120101100002111211120012010111012200200201', 3)",
        "parseInt('14mnsu689fka', 36)",
    ] {
        for handler in [false, true] {
            // Configuration evaluation spreads arguments; compiled handlers refuse spread calls.
            if !handler && expression.contains("(...[") {
                continue;
            }
            // These contracts have different evaluator and emitter support.
            if handler
                && (expression.contains("[a[b]]") || expression.contains("[^]]") || expression.contains("[a-z--x]"))
            {
                continue;
            }
            let tmp = tempfile::tempdir().unwrap();
            let (declaration, result) = if handler {
                (String::new(), expression.to_string())
            } else {
                (format!("const folded = {expression};"), "folded".into())
            };
            std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\n{declaration}\nconst __probe = mutation({{}}, ()=>{result}); export {{ __probe as probe }}; export default defineConfig({{ name:'refusal' }});")).unwrap();
            let (out, report) = checked(tmp.path());
            assert_eq!(out.status.code(), Some(1), "{expression}, handler={handler}: {report}");
            let diagnostic = &report["diagnostics"][0];
            assert!(diagnostic["location"].is_object(), "{expression}: {report}");
            assert!(diagnostic["help"].is_string(), "{expression}: {report}");
        }
    }
}

#[test]
fn javascript_invalid_regex_literals_receive_syntax_diagnostics() {
    for expression in ["/a++a/g", r"/[\k<a>]/u"] {
        let mut node = Command::new("node")
            .args(["--check", "--input-type=module"])
            .stdin(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        std::io::Write::write_all(node.stdin.as_mut().unwrap(), expression.as_bytes()).unwrap();
        drop(node.stdin.take());
        let node = node.wait_with_output().unwrap();
        assert!(!node.status.success(), "{expression}");
        assert!(String::from_utf8_lossy(&node.stderr).contains("SyntaxError"));
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';const __probe = mutation({{}}, ()=>{expression}); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{expression}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert_eq!(diagnostic["category"], "invalid-source", "{report}");
        assert_eq!(diagnostic["code"], "F1001", "{report}");
        assert!(
            diagnostic["message"].as_str().unwrap().starts_with("syntax error:"),
            "{report}"
        );
        assert_eq!(diagnostic["location"]["file"], "spacepress.config.ts");
    }
}

#[test]
fn unsupported_features_have_positions_and_actionable_help() {
    for (source, message) in [
        (
            "const helper = (value: any) => value; return helper('x');",
            "`any` isn't allowed",
        ),
        ("function* numbers() { yield 1; } return [...numbers()];", "generators"),
        ("return process.cwd();", "isn't available on `process`"),
        ("return new Map().size;", "an empty `new Map()` needs type arguments"),
        (
            "const m = new Map<string, number>(); m.set('a', 'b'); return m.size;",
            "\"b\" isn't assignable to number",
        ),
        (
            "const s: Set<number> = new Set<number>(); const t: Set<number | string> = s; return t.size;",
            "isn't assignable to Set<number | string>",
        ),
        (
            "const f=(value:string)=>typeof value; return f();",
            "missing required function arguments",
        ),
        (
            "function identity<T>(value: T): T { return value; } return identity('x');",
            "generic runtime functions aren't supported",
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\nconst __probe = mutation({{}}, ()=>{{ {source} }}); export {{ __probe as probe }}; export default defineConfig({{ name:'diagnostics' }});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let d = &report["diagnostics"][0];
        assert!(d["message"].as_str().unwrap().contains(message), "{report}");
        assert!(d["location"].is_object(), "{report}");
        assert!(!d["help"].as_str().unwrap().is_empty(), "{report}");
    }
}

#[test]
fn configuration_refuses_unsupported_coercion_at_the_call_site() {
    for expression in [
        "'ab'.repeat({valueOf: () => 2})",
        "'abc'.slice({valueOf: () => 1})",
        "'a,b,c'.split(',', {valueOf: () => 2})",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\nconst result = {expression};\nconst __probe = mutation({{}}, ()=>result); export {{ __probe as probe }}; export default defineConfig({{ name:'coercion' }});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(diagnostic["message"].as_str().unwrap().contains("coercion"), "{report}");
        assert_eq!(diagnostic["location"]["line"], 2);
        assert!(diagnostic["help"].as_str().unwrap().contains("handler"));
    }
}

#[test]
fn keyset_requires_a_direction_and_owns_the_order() {
    for (options, problem) in [
        ("keyset: 'last'", "`keyset` must be"),
        ("orderBy: { id: 'asc' }, keyset: 'desc'", "remove `orderBy`"),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!(
                r#"
            import {{ defineConfig, table, query }} from "spacepress";
            export const notes = table({{}});
            export const page = query({{}}, async ({{ db }}) => await db.notes.paginate({{ {options} }}));
            export default defineConfig({{}});
        "#
            ),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        assert!(
            report["diagnostics"][0]["message"].as_str().unwrap().contains(problem),
            "{report}"
        );
    }
}

#[test]
fn query_calls_refuse_extra_options_arguments_at_the_call_site() {
    for method in ["list", "count", "paginate"] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, table, mutation}} from 'spacepress';\nconst notes = table({{}});\nexport {{ notes }}; const __probe = mutation({{}}, async({{ db }})=>{{let n=0; await db.notes.{method}({{}}, n++); return n;}}); export {{ __probe as probe }}; export default defineConfig({{ name:'queryarity' }});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        assert_eq!(report["diagnostics"][0]["location"]["line"], 3, "{report}");
    }
}

#[test]
fn database_builders_refuse_discarded_arguments_at_the_call_site() {
    for expression in [
        "db.notes.create({count: 1}, n++)",
        "db.notes.update(1, {count: 1}, n++)",
        "db.notes.delete(1, n++)",
        "db.notes.get(1, {}, n++)",
        "db.insert(notes).values({count: 1})",
        "db.query.notes.findMany({})",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, table, f, mutation}} from 'spacepress';\nconst notes=table({{count:f.integer().optional()}});\nexport {{ notes }}; const __probe = mutation({{}}, async({{ db }})=>{{let n=0; await {expression}; return n;}}); export {{ __probe as probe }}; export default defineConfig({{ name:'builderarity' }});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{expression}: {report}");
        assert_eq!(
            report["diagnostics"][0]["location"]["line"], 3,
            "{expression}: {report}"
        );
    }
}

#[test]
fn dynamic_large_radix_values_fail_as_an_explicit_runtime_refusal() {
    let actual = php(
        r#"
        require $argv[1];
        try {
            \SpacePress\Js::parseInt('120101100002111211120012010111012200200201', 3);
            echo json_encode(['accepted']);
        } catch (\SpacePress\JsError $error) {
            echo json_encode([$error->jsName, $error->getMessage()]);
        }
    "#,
        &[&root().join("runtime/SpacePress/bootstrap.php")],
    );
    assert_eq!(
        actual,
        serde_json::json!(["RangeError", "parseInt with this radix requires a safe integer result"])
    );
}

#[test]
fn configuration_validates_callbacks_before_empty_input_shortcuts() {
    for expression in [
        "Array.from([], null)",
        "[].map(null)",
        "[].reduce(null, 0)",
        "[].map(Math)",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\nconst value = (() => {{try {{ {expression}; return 0; }} catch (e) {{ return 1; }} }})();\nconst __probe = mutation({{}}, ()=>value); export {{ __probe as probe }}; export default defineConfig({{}});" )).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{expression}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert_eq!(diagnostic["message"], "callback must be a function", "{report}");
        assert_eq!(diagnostic["location"]["line"], 2, "{report}");
    }
}

#[test]
fn schema_builders_refuse_discarded_arguments_at_the_call_site() {
    for expression in [
        "f.text({}, 1)",
        "f.text().optional(false)",
        "f.text().default('x', 1)",
        "f.json<string>(1)",
        "f.select(['a'], 1)",
        "defineConfig({}, 1)",
        "mutation({}, ()=>1, 1)",
        "new HttpError(400, 'bad', 'message')",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{f, defineConfig, mutation}} from 'spacepress'; import {{HttpError}} from 'spacepress/server';\nconst invalid = {expression};\nconst __probe = mutation({{}}, ()=>1); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{expression}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(
            diagnostic["message"].as_str().unwrap().contains("unsupported overload"),
            "{report}"
        );
        assert_eq!(diagnostic["location"]["line"], 2, "{report}");
    }
}

#[test]
fn configuration_refuses_calls_that_lose_an_extracted_method_receiver() {
    for source in [
        "const trim=' x '.trim; const result=trim();",
        "const result=String(''.trim);",
        "const result=[''.trim].join(',');",
        "const result='abc'.includes(''.trim);",
        "const a=[1]; const result=a.map===a.map;",
        "const a=[1]; const result=a['map']===a['map'];",
        "const a=[1]; const result=[a.map].includes(a.map);",
        "const holder={method:' abc '.trim}; const result=holder.method();",
        "const holder={'method':' abc '.trim}; const result=holder['method']();",
        "const methods=[' abc '.trim]; const result=methods[0]();",
        "const methods=[' abc '.trim]; const result=methods['0']();",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\n{source}\nconst __probe = mutation({{}}, ()=>result); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{source}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(
            diagnostic["message"].as_str().unwrap().contains("extracted methods"),
            "{report}"
        );
        assert_eq!(diagnostic["location"]["line"], 2);
    }
}

#[test]
fn prototype_setter_literals_are_refused_in_configuration_and_handlers() {
    // Only `__proto__: null` (a null-prototype object) is supported; any other value would
    // install a prototype.
    for (expression, folded) in [
        ("{__proto__: {}}", true),
        ("{'__proto__': {}}", false),
        ("{__proto__: Object.prototype}", true),
        ("{__proto__: undefined}", false),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        let declaration = if folded {
            format!("const result = Object.hasOwn({expression}, '__proto__');")
        } else {
            String::new()
        };
        let body = if folded {
            "result".into()
        } else {
            format!("Object.hasOwn({expression}, '__proto__')")
        };
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\n{declaration}\nconst __probe = mutation({{}}, ()=>{body}); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(
            diagnostic["message"]
                .as_str()
                .unwrap()
                .contains("prototype setter syntax"),
            "{report}"
        );
        assert!(diagnostic["location"].is_object());
        assert!(diagnostic["help"].as_str().unwrap().contains("computed"));
    }
}

#[test]
fn unknown_configuration_builtin_properties_are_located_refusals() {
    for expression in [
        "typeof 'x'.notReal",
        "typeof [].notReal",
        "typeof Math.notReal",
        "typeof /x/.global",
        "typeof [1, 2]['01']",
        "typeof [1, 2]['+1']",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\nconst folded={expression};\nconst __probe = mutation({{}}, ()=>folded); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{expression}: {report}");
        assert!(
            report["diagnostics"][0]["message"]
                .as_str()
                .unwrap()
                .contains("unsupported built-in property"),
            "{report}"
        );
        assert_eq!(report["diagnostics"][0]["location"]["line"], 2);
    }
}

#[test]
fn console_results_preserve_undefined_and_emit_the_log() {
    let tmp = tempfile::tempdir().unwrap();
    let entry = tmp.path().join("spacepress.config.ts");
    std::fs::write(&entry, "import {defineConfig, mutation} from 'spacepress'; const __probe = mutation({}, ()=>{const result=console.warn('builtin-return-marker');return [typeof result,result===undefined,result===null];}); export { __probe as probe }; export default defineConfig({ name:'logresult' });").unwrap();
    let node = Command::new("node")
        .arg(root().join("tests/differential/run-node.mjs"))
        .arg(&entry)
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    assert!(String::from_utf8_lossy(&node.stderr).contains("builtin-return-marker"));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-logresult/sp/app");
    let actual = Command::new("php").args(["-r", r#"require $argv[1]; $schema=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\SpacePressApp\\'.$schema['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn());"#]).arg(content.join("plugins/spacepress-runtime/sp/bootstrap.php")).arg(app).output().unwrap();
    assert!(actual.status.success(), "{}", String::from_utf8_lossy(&actual.stderr));
    assert!(String::from_utf8_lossy(&actual.stderr).contains("builtin-return-marker"));
    assert_eq!(
        serde_json::from_slice::<Value>(&actual.stdout).unwrap(),
        expected["cases"]["probe"]["data"]
    );
}

#[test]
fn dynamic_engine_dependent_math_delegates_to_libm() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress'; const power=(base:number,exponent:number)=>Math.pow(base,exponent); const log=(value:number)=>Math.log(value); const exp=(value:number)=>Math.exp(value); const __probe = mutation({}, ()=>[Math.abs(power(3,35)-50031545098999707)<1000, Math.abs(power(45.29,-1)-1/45.29)<1e-12, Math.abs(log(3)-1.0986122886681098)<1e-12, Math.abs(exp(1)-2.718281828459045)<1e-12]); export { __probe as probe }; export default defineConfig({ name:'powerlibm' });").unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"require $argv[1];$schema=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\SpacePressApp\\'.$schema['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn());"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-powerlibm/sp/app"),
        ],
    );
    assert_eq!(result, json!([true, true, true, true]));
}

#[test]
fn configuration_refuses_unmodeled_inherited_properties() {
    for expression in [
        "(() => { const {toString='fallback'}={}; return typeof toString; })()",
        "(() => { const {valueOf}={}; return typeof valueOf; })()",
        "typeof ({}).toString",
        "typeof ({}).constructor",
        "typeof ({}).hasOwnProperty",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\nconst folded={expression};\nconst __probe = mutation({{}}, ()=>folded); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{expression}: {report}");
        assert!(
            report["diagnostics"][0]["message"]
                .as_str()
                .unwrap()
                .contains("inherited configuration properties"),
            "{report}"
        );
        assert_eq!(report["diagnostics"][0]["location"]["line"], 2);
    }
}

#[test]
fn json_annotations_refuse_unrepresentable_wire_values_at_the_source() {
    for annotation in [
        "undefined[]",
        "{ required: undefined }",
        "{ nested: { values: undefined[] } }",
        "Date",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{f,table,defineConfig}} from 'spacepress';\nconst __rows = table({{ values: f.json<{annotation}>().optional() }}); export {{ __rows as rows }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let d = &report["diagnostics"][0];
        assert_eq!(
            d["message"], "JSON schemas must accept their serialized values",
            "{report}"
        );
        assert_eq!(d["location"]["line"], 2);
        assert!(d["help"].as_str().unwrap().contains("null"));
    }
}

#[test]
fn action_results_refuse_implicit_typed_date_serialization() {
    for expression in ["new Date(0)", "({date: new Date(0)})", "[new Date(0)]"] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\nconst __probe = mutation({{}}, ()=>({expression})); export {{ __probe as probe }}; export default defineConfig({{}});" )).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let d = &report["diagnostics"][0];
        assert_eq!(d["message"], "typed Dates require explicit JSON serialization");
        assert_eq!(d["location"]["line"], 2);
        assert!(d["help"].as_str().unwrap().contains("action"));
    }
}

#[test]
fn typed_date_coercion_formats_through_date_to_string() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        "import {defineConfig, mutation} from 'spacepress';\nconst __probe = mutation({}, ()=>[String(new Date(NaN)), `${new Date(0)}`.includes('1970'), String([new Date(0)]).includes('1970'), [new Date(0)].join().includes('1970'), (new Date(0) + '').includes('1970'), ''.concat(new Date(0)).includes('1970')]); export { __probe as probe }; export default defineConfig({ name: 'datecoerce' });",
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"date_default_timezone_set('UTC');require $argv[1];$schema=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\SpacePressApp\\'.$schema['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn());"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-datecoerce/sp/app"),
        ],
    );
    assert_eq!(result, json!(["Invalid Date", true, true, true, true, true]));
}

#[test]
fn dynamic_array_prototype_writes_are_refused() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(tmp.path().join("sp/helper.js"), "export function probe(){const key='__proto__';const a=[];try {a[key]=1;} catch(e) {return [e.name,Object.hasOwn(a,key)];} return ['accepted'];}").unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';import {probe} from './sp/helper.js';const __probe = mutation({}, ()=>probe()); export { __probe as probe }; export default defineConfig({ name:'prototyperefusal' });").unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"require $argv[1];$s=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\\SpacePressApp\\'.$s['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user'=>null])));"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-prototyperefusal/sp/app"),
        ],
    );
    assert_eq!(result, json!(["TypeError", false]));
}

#[test]
fn function_string_conversion_is_refused_at_known_and_dynamic_boundaries() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';\nconst __probe = mutation({}, ()=>String(()=>1)); export { __probe as probe }; export default defineConfig({});").unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert_eq!(
        report["diagnostics"][0]["message"],
        "function string coercion isn't supported"
    );
    assert_eq!(report["diagnostics"][0]["location"]["line"], 2);
    write_app(tmp.path().join("sp/helper.js"),
        "function convert(value){return String(value);} export function probe(){try{return convert(()=>1);}catch(e){return e.name;}}",
    )
    .unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';import {probe} from './sp/helper.js';const __probe = mutation({}, ()=>probe()); export { __probe as probe }; export default defineConfig({ name:'functionrefusal' });").unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"require $argv[1];$s=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\\SpacePressApp\\'.$s['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(),\SpacePress\Seam::ctx(['user'=>null])));"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-functionrefusal/sp/app"),
        ],
    );
    assert_eq!(result, "TypeError");
}

#[test]
fn non_iso_date_literals_parse_or_return_invalid_date() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("sp/dates.js"),
        "export function missing() { return Number.isNaN(Date.parse()); }",
    )
    .unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import {defineConfig, mutation} from 'spacepress';
import {missing} from './sp/dates.js';
export const probe = mutation({}, () => [
  Number.isFinite(new Date('2020-1-1').getTime()),
  isNaN(new Date('-000000-01-01').getTime()),
  new Date('Thu, 01 Jan 1970 00:00:00 GMT').getTime(),
  Date.parse('01/02/50'),
  new Date(50 as unknown as string).getTime(),
  Date.parse(50 as unknown as string),
  missing()
]);
export default defineConfig({ name: 'dateparse' });"#,
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"date_default_timezone_set('UTC');require $argv[1];$schema=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\SpacePressApp\\'.$schema['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn());"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-dateparse/sp/app"),
        ],
    );
    assert_eq!(
        result,
        json!([true, true, 0, -631065600000_i64, 50, -631152000000_i64, true])
    );
}

#[test]
fn native_error_inspection_is_refused_during_configuration_evaluation() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(tmp.path().join("sp/helper.js"), "export function probe(){try{arguments.callee;}catch(e){return [Object.hasOwn(e,'name'),Object.hasOwn(e,'message'),Object.keys(e)];}}").unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';import {probe} from './sp/helper.js';const folded=probe();const __probe = mutation({}, ()=>folded); export { __probe as probe }; export default defineConfig({});").unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert_eq!(
        report["diagnostics"][0]["message"],
        "restricted arguments properties aren't supported during configuration evaluation"
    );
    assert_eq!(report["diagnostics"][0]["location"]["file"], "sp/helper.js");
}

#[test]
fn undefined_cannot_be_narrowed_through_a_null_annotation_or_conditional_var() {
    for body in [
        "const r: string|null = ['a'].find(()=>false); return r!==null && Boolean(r);",
        "if(false) var x=1; return String(x+1);",
        "if(false) var x:number=1; return String(x+1);",
        "while(false) {var x=1;} return String(x+1);",
        "for(;false;) {var x=1;} return String(x+1);",
        "switch(0) {case 1: var x=1;} return String(x+1);",
        "try {if(true) throw Error('stop'); var x=1;} catch {} return String(x+1);",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"),format!("import {{defineConfig, mutation}} from 'spacepress';\nconst __probe = mutation({{}}, ()=>{{{body}}}); export {{ __probe as probe }}; export default defineConfig({{ name:'undefinedflow' }});" )).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{body}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(diagnostic["location"].is_object(), "{body}: {report}");
    }
}

#[test]
fn engine_dependent_properties_and_unmodeled_flat_depths_are_located_refusals() {
    for (source, message) in [
        (
            r"return /[\w-a]/.test('-');",
            "character-class escapes adjacent to hyphens aren't supported",
        ),
        (
            r"return /[a-\d]/.test('`');",
            "character-class escapes adjacent to hyphens aren't supported",
        ),
        ("return [[1]].flat(2);", "typed flat() supports only depths 0 and 1"),
        (
            "return [[1]].flat({valueOf:()=>1});",
            "typed flat() supports only depths 0 and 1",
        ),
        (
            "const flatten=(depth:number)=>[[1]].flat(depth); return flatten(0);",
            "typed flat() supports only depths 0 and 1",
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\nconst __probe = mutation({{}}, ()=>{{ {source} }}); export {{ __probe as probe }}; export default defineConfig({{ name:'boundaries' }});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{source}: {report}");
        let d = &report["diagnostics"][0];
        assert!(d["message"].as_str().unwrap().contains(message), "{source}: {report}");
        assert_eq!(d["location"]["file"], "spacepress.config.ts");
        assert!(!d["help"].as_str().unwrap().is_empty(), "{report}");
    }
}

#[test]
fn optional_chains_refuse_unguarded_continuations_at_source() {
    for expression in ["a?.b[n++]", "a?.b.c", "a?.b().c", "a?.b()()", "a?.b?.c[n++]"] {
        for javascript in [false, true] {
            let tmp = tempfile::tempdir().unwrap();
            let body = format!("const a=null;let n=0;try{{{expression};}}catch{{}}return n;");
            let handler = if javascript {
                write_app(
                    tmp.path().join("sp/helper.js"),
                    format!("export function probe(){{{body}}}"),
                )
                .unwrap();
                "probe".to_string()
            } else {
                format!("()=>{{{body}}}")
            };
            let import = if javascript {
                "import {probe} from './sp/helper.js';"
            } else {
                ""
            };
            std::fs::write(tmp.path().join("spacepress.config.ts"),format!("import {{defineConfig, mutation}} from 'spacepress';{import}const __probe = mutation({{}}, {handler}); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
            let (out, report) = checked(tmp.path());
            assert_eq!(out.status.code(), Some(1), "{expression}: {report}");
            let diagnostic = &report["diagnostics"][0];
            assert!(
                diagnostic["message"]
                    .as_str()
                    .unwrap()
                    .contains("continuation of an optional chain"),
                "{report}"
            );
            assert!(diagnostic["location"].is_object(), "{report}");
            assert!(
                diagnostic["help"]
                    .as_str()
                    .unwrap()
                    .contains("guard each nullable step"),
                "{report}"
            );
        }
    }
}

#[test]
fn missing_reads_cannot_satisfy_nullable_required_arguments() {
    for source in [
        "const a:number[]=[];f(a[0]);",
        "const a:[number]=[1];a.pop();f(a[0]);",
        "const a:Record<string,number>={};f(a.x);",
        "const a:Record<string,number>={};f(a['x']);",
        "const a:{x?:number}={};f(a.x);",
        "const a:{x?:number}={};f(a['x']);",
        "function g(a:{x:number}|null){f(a?.x);}g(null);",
        "function g(a:{x:number}|null){f(a?.['x']);}g(null);",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"),format!("import {{defineConfig, mutation}} from 'spacepress';const __probe = mutation({{}}, ()=>{{function f(v:number|null){{return typeof Number(v);}}{source}return 0;}}); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{source}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(
            diagnostic["message"].as_str().unwrap().contains("function expects"),
            "{report}"
        );
        assert!(
            diagnostic["message"].as_str().unwrap().contains("undefined"),
            "{report}"
        );
        assert!(diagnostic["location"].is_object(), "{report}");
    }
}

#[test]
fn unsupported_native_properties_are_not_fabricated_as_undefined() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(tmp.path().join("sp/helper.js"), "function read(value,key){try{return ['accepted',typeof value[key]];}catch(e){return [e.name,e.message];}}function get(value,key){return value[key];}export function probe(){const a=[];a.custom=2;return [read(new Set(),'union'),read([],'copyWithin'),typeof get({},'missing'),get(a,'custom'),typeof get('ab','flags')];}").unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';import {probe} from './sp/helper.js';const __probe = mutation({}, ()=>probe()); export { __probe as probe }; export default defineConfig({ name:'nativeproperties' });").unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"require $argv[1];$s=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\\SpacePressApp\\'.$s['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user'=>null])));"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-nativeproperties/sp/app"),
        ],
    );
    assert_eq!(
        result,
        json!([
            ["TypeError", "Unsupported built-in set.union"],
            ["TypeError", "Unsupported built-in array.copyWithin"],
            "undefined",
            2,
            "undefined"
        ])
    );
}

#[test]
fn typed_data_reads_refuse_unmodeled_inherited_values() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), r#"
import {defineConfig, mutation} from 'spacepress';
const __probe = mutation({}, ()=>{
  const o:Record<string,undefined>={};
  const key='to'+'String';
  const optional:{toString?:undefined}={};
  const cases=[()=>typeof o.toString,()=>typeof o['valueOf'],()=>typeof o[key],()=>{const {toString}=o;return typeof toString;},()=>typeof optional.toString,()=>typeof optional['toString'],()=>{const n:Record<string,number>={};n.valueOf ||=1;return typeof 0;}];
  return cases.map(f=>{try{return ['accepted',f()];}catch(e){return [e.name,e.message];}});
}); export { __probe as probe }; export default defineConfig({ name:'typeddatareads' });
"#).unwrap();
    let content = build_wp(tmp.path());
    let result = php(
        r#"require $argv[1];$s=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\\SpacePressApp\\'.$s['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user'=>null])));"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-typeddatareads/sp/app"),
        ],
    );
    assert_eq!(
        result,
        json!(vec![
            vec![
                "TypeError",
                "Inherited properties are not supported by typed data reads"
            ];
            7
        ])
    );
}

#[test]
fn native_method_inventory_requires_an_accepted_or_refused_contract() {
    let node = Command::new("node").args(["-e", r#"
const owners={object:Object,array:Array,string:String,number:Number,boolean:Boolean,regex:RegExp,date:Date,set:Set,map:Map,function:Function,Math:{prototype:Math}};
const methods=Object.entries(owners).flatMap(([surface,owner])=>Object.entries(Object.getOwnPropertyDescriptors(owner.prototype)).filter(([name,descriptor])=>name!=='constructor'&&typeof descriptor.value==='function').map(([name])=>[surface,name]));
process.stdout.write(JSON.stringify(methods));
"#]).output().unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let methods: Vec<(String, String)> = serde_json::from_slice(&node.stdout).unwrap();
    assert!(methods.len() > 100, "unexpected native inventory: {}", methods.len());
    for (surface, name) in methods {
        assert!(
            spacepress::builtins::contract(&surface, &name).is_some(),
            "native {surface}.{name} needs an accepted or explicitly refused shared contract"
        );
    }
}

#[test]
fn parameter_default_scope_limits_are_located_refusals() {
    for source in [
        "const x=1;function f(a=()=>x){var x=2;return a();}f();",
        "const b=7;function f(a=b,b=1){return [a,b];}f();",
        "const a=7;function f(a=a){return a;}f();",
        "const x=1;function f({a=()=>x}={}){var x=2;return a();}f();",
        "const x=1;function f(a=()=>x){const x=2;return a();}f();",
        "const b=7;function f(a=()=>b,b=1){return a();}f();",
        "const b=7;function f(a=(()=>b)(),b=1){return a;}f();",
    ] {
        for javascript in [false, true] {
            let tmp = tempfile::tempdir().unwrap();
            let body = if javascript {
                write_app(
                    tmp.path().join("sp/helper.js"),
                    format!("export function probe(){{{source}return 0;}}"),
                )
                .unwrap();
                "import {probe} from './sp/helper.js';const __probe = mutation({}, ()=>probe()); export { __probe as probe }; export default defineConfig({});".to_string()
            } else {
                format!(
                    "{source}const __probe = mutation({{}}, ()=>0); export {{ __probe as probe }}; export default defineConfig({{}});"
                )
            };
            std::fs::write(
                tmp.path().join("spacepress.config.ts"),
                format!("import {{defineConfig}} from 'spacepress';{body}"),
            )
            .unwrap();
            let (out, report) = checked(tmp.path());
            assert_eq!(out.status.code(), Some(1), "{source}: {report}");
            let diagnostic = &report["diagnostics"][0];
            assert!(
                diagnostic["message"]
                    .as_str()
                    .unwrap()
                    .starts_with("parameter defaults"),
                "{report}"
            );
            assert!(diagnostic["location"].is_object(), "{report}");
            assert!(diagnostic["help"].as_str().unwrap().contains("pass"), "{report}");
        }
    }
}

#[test]
fn missing_string_compound_reads_do_not_fabricate_a_string_result_type() {
    for (declaration, access) in [
        ("const o:Record<string,string>={};", "o.x"),
        ("const o:Record<string,string>={};", "o['x']"),
        ("const o:string[]=[];", "o[0]"),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"),format!("import {{defineConfig, mutation}} from 'spacepress';const __probe = mutation({{}}, ()=>{{{declaration}const v=({access}+=1);return [String(v),`${{v}}`];}}); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(
            diagnostic["message"].as_str().unwrap().contains("ambiguous"),
            "{report}"
        );
        assert!(diagnostic["location"].is_object(), "{report}");
    }
}

#[test]
fn undefined_bindings_are_located_refusals_in_all_runtime_binding_forms() {
    for source in [
        "function f(undefined){return String(undefined);}f(3);",
        "const undefined=3;String(undefined);",
        "const {a:undefined}={a:3};String(undefined);",
        "const {...undefined}={a:3};String(undefined);",
        "const [...undefined]=[3];String(undefined);",
        "function f(...undefined){return String(undefined);}f(3);",
        "try{throw 3;}catch(undefined){String(undefined);}",
        "for(const undefined in {a:3}){String(undefined);}",
        "for(const undefined of [3]){String(undefined);}",
        "function undefined(){return 3;}undefined();",
        "class undefined{};new undefined();",
        "import {n as undefined} from './sp/binding-helper.js';String(undefined);",
        "import undefined from './sp/binding-helper.js';String(undefined);",
        "import * as undefined from './sp/binding-helper.js';String(undefined);",
    ] {
        for javascript in [false, true] {
            let tmp = tempfile::tempdir().unwrap();
            write_app(
                tmp.path().join("sp/binding-helper.js"),
                "export const n=3;export default 3;",
            )
            .unwrap();
            let body = if javascript {
                write_app(
                    tmp.path().join("sp/binding-probe.js"),
                    format!("{source}export function probe(){{return 0;}}"),
                )
                .unwrap();
                "import {probe} from './sp/binding-probe.js';const __probe = mutation({}, ()=>probe()); export { __probe as probe }; export default defineConfig({});".to_string()
            } else {
                format!(
                    "{source}const __probe = mutation({{}}, ()=>0); export {{ __probe as probe }}; export default defineConfig({{}});"
                )
            };
            std::fs::write(
                tmp.path().join("spacepress.config.ts"),
                format!("import {{defineConfig}} from 'spacepress';{body}"),
            )
            .unwrap();
            let (out, report) = checked(tmp.path());
            assert_eq!(out.status.code(), Some(1), "{source}: {report}");
            let diagnostic = &report["diagnostics"][0];
            if source.starts_with("class undefined") && !javascript {
                assert!(
                    diagnostic["message"].as_str().unwrap().contains("Class name cannot be"),
                    "{report}"
                );
            } else {
                assert!(
                    diagnostic["message"]
                        .as_str()
                        .unwrap()
                        .contains("bindings named `undefined`"),
                    "{source}: {report}"
                );
                assert!(
                    diagnostic["help"].as_str().unwrap().contains("different name"),
                    "{report}"
                );
            }
            assert!(diagnostic["location"].is_object(), "{report}");
        }
    }
}

#[test]
fn deferred_lexical_captures_and_missing_required_callback_slots_are_located_refusals() {
    for (source, message) in [
        (
            "const x=1;function foo(){const f=()=>x;const x=2;return f();}return foo();",
            "before its lexical declaration",
        ),
        (
            "const x=1;{const f=()=>x;const {x}={x:2};return f();}",
            "before its lexical declaration",
        ),
        (
            "return Array.from([1], function(this:{add:number}, v){return this.add + v;}, {add:'bad'});",
            "but it receives",
        ),
        (
            "function cb(x:number,i:number,a:number[],missing:null){return String(missing);}return [1].map(cb);",
            "never supplies required parameter 4",
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"),format!("import {{defineConfig, mutation}} from 'spacepress';const __probe = mutation({{}}, ()=>{{{source}}}); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(diagnostic["message"].as_str().unwrap().contains(message), "{report}");
        assert!(diagnostic["location"].is_object(), "{report}");
        assert!(
            diagnostic["help"].as_str().is_some_and(|help| !help.is_empty()),
            "{report}"
        );
    }
}

#[test]
fn lexical_initialization_refusals_cover_loop_sources_reads_and_assignments() {
    for body in [
        "const x=7;for(const x of [x])return x;return 0;",
        "const x=5;for(const [x=x] of [[undefined]])return x;return 0;",
        "const x=5;for(let [x=x] of [[undefined]])return x;return 0;",
        "const b=5;const rows:{a?:number;b:number}[]=[{b:1}];for(const {a=b,b} of rows)return a;return 0;",
        "const x='key';for(const x in {[x]:1})return x;return '';",
        "let x=7;for(let x of [(x=2)])return x;return 0;",
        "const x=7;for(const x of [()=>x])return x();return 0;",
        "const x=7;for(let x=x;false;){}return x;",
        "const x=7;{const y=x;let x=2;return y;}",
        "let x=7;{x=2;let x=3;return x;}",
    ] {
        for handler in [false, true] {
            let tmp = tempfile::tempdir().unwrap();
            let (declaration, result) = if handler {
                (String::new(), format!("(()=>{{{body}}})()"))
            } else {
                (format!("const folded=(()=>{{{body}}})();"), "folded".into())
            };
            std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';{declaration}const __probe = mutation({{}}, ()=>{result}); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
            let (out, report) = checked(tmp.path());
            assert_eq!(out.status.code(), Some(1), "{body}, handler={handler}: {report}");
            let diagnostic = &report["diagnostics"][0];
            let message = if handler {
                "before its lexical declaration"
            } else {
                "isn't initialized"
            };
            assert!(diagnostic["message"].as_str().unwrap().contains(message), "{report}");
            assert!(diagnostic["location"].is_object(), "{report}");
            assert!(
                diagnostic["help"].as_str().is_some_and(|help| !help.is_empty()),
                "{report}"
            );
        }
    }
}

#[test]
fn error_options_refuse_inherited_causes_in_typed_and_checked_javascript() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(tmp.path().join("sp/helper.js"), "class Base {cause(){}} class Options extends Base {} export function read(){try{return Object.hasOwn(new Error('x',new Options()),'cause');}catch(e){return [e.name,e.message];}}").unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';import {read} from './sp/helper.js';class Base {cause(){}} class Options extends Base {} const __test = mutation({}, ()=>{let typed:string[]=[];try{Object.hasOwn(new Error('x',new Options()),'cause');}catch(e){typed=[e.name,e.message];}return [typed,read()];}); export { __test as test }; export default defineConfig({ name:'errorcause' });").unwrap();
    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-errorcause/sp/app");
    let actual = php(
        r#"
        require $argv[1];
        require $argv[2] . '/functions.php';
        echo \SpacePress\Js::jsonStringify(\SpacePressApp\action__test());
    "#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php"), &app],
    );
    assert_eq!(
        actual,
        json!([
            ["TypeError", "Error cause is not supported"],
            ["TypeError", "Error cause is not supported"]
        ])
    );
}

#[test]
fn writes_to_named_exports_refuse_before_importers_can_go_stale() {
    for (file, source, import) in [
        (
            "sp/counter.js",
            "export let value=0;export function inc(){value++;}",
            "import {value,inc} from './sp/counter.js';",
        ),
        (
            "sp/counter.ts",
            "let counter=0;export {counter as value};export function inc(){counter++;}",
            "import {value,inc} from './sp/counter.ts';",
        ),
        (
            "sp/counter.js",
            "export var value=0;export function inc(){value++;}",
            "import * as counter from './sp/counter.js';const {value,inc}=counter;",
        ),
        (
            "sp/counter.js",
            "let value=0;export {value as default};export function inc(){value++;}",
            "import value,{inc} from './sp/counter.js';",
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        write_app(tmp.path().join(file), source).unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';{import}inc();const folded=value;const __probe = mutation({{}}, ()=>folded); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let diagnostic = &report["diagnostics"][0];
        assert_eq!(
            diagnostic["message"], "reassigning named exports isn't supported",
            "{report}"
        );
        assert_eq!(diagnostic["location"]["file"], file, "{report}");
        assert!(
            diagnostic["help"].as_str().is_some_and(|help| help.contains("const")),
            "{report}"
        );
    }
}

#[test]
fn typed_array_calls_refuse_own_overrides_installed_by_javascript() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("sp/array-overrides.js"),
        "export function installArrayOverrides(a,b){a.map=()=>[99];b.join=()=>'own';}",
    )
    .unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';import {installArrayOverrides} from './sp/array-overrides.js';const __test = mutation({}, ()=>{const a=[1,2],b=[1,2];installArrayOverrides(a,b);let mapped:string[]=[];let joined:string[]=[];try{a.map(x=>x+1);}catch(e){mapped=[e.name,e.message];}try{b.join('-');}catch(e){joined=[e.name,e.message];}return [mapped,joined];}); export { __test as test }; export default defineConfig({ name:'arraynative' });").unwrap();
    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-arraynative/sp/app");
    let actual = php(
        r#"
        require $argv[1];
        require $argv[2] . '/functions.php';
        echo \SpacePress\Js::jsonStringify(\SpacePressApp\action__test());
    "#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php"), &app],
    );
    assert_eq!(
        actual,
        json!([
            [
                "TypeError",
                "Own array method overrides are not supported by typed calls"
            ],
            [
                "TypeError",
                "Own array method overrides are not supported by typed calls"
            ]
        ])
    );
}

#[test]
fn configuration_evaluation_refuses_destructured_var_loops_like_handlers() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';const folded=(()=>{for(var [x] of [[1]])return x;return 0;})();const __probe = mutation({}, ()=>folded); export { __probe as probe }; export default defineConfig({});").unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    let diagnostic = &report["diagnostics"][0];
    assert_eq!(
        diagnostic["message"], "destructured var loops aren't supported yet",
        "{report}"
    );
    assert_eq!(diagnostic["location"]["file"], "spacepress.config.ts", "{report}");
    assert_eq!(
        diagnostic["help"], "use const or let for loop destructuring",
        "{report}"
    );
}

#[test]
fn named_function_expressions_bind_their_name_inside_themselves() {
    // The inner name shadows an outer binding of the same name, at build time and in a handler.
    for declaration in [
        "const x=7;const folded=(function x(){return typeof x;})();",
        "const x=7;const folded=()=> (function x(){return typeof x;})();",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';{declaration}const __probe = mutation({{}}, ()=>folded); export {{ __probe as probe }}; export default defineConfig({{}});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(0), "{declaration}: {report}");
    }
    // Strict JavaScript throws on a write to the name, so it is refused where it is written.
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';\nconst f=function g(){ g = () => 1; return 1; };\nconst __probe = mutation({}, ()=>f()); export { __probe as probe }; export default defineConfig({});").unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    let diagnostic = &report["diagnostics"][0];
    assert!(
        diagnostic["message"]
            .as_str()
            .unwrap()
            .contains("assigning to a named function expression's own name"),
        "{report}"
    );
    assert_eq!(diagnostic["location"]["line"], 2, "{report}");
    assert!(
        diagnostic["help"].as_str().unwrap().contains("local variable"),
        "{report}"
    );
    // A parameter default runs where the name is still the function, so writing it is refused too.
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("sp/h.mjs"),
        "export const run = () => { const fn = function f(x = (f = () => 1)) { return x; }; return fn(); };\n",
    )
    .unwrap();
    std::fs::write(tmp.path().join("spacepress.config.ts"), "import {defineConfig, mutation} from 'spacepress';\nimport { run } from './sp/h.mjs';\nconst __probe = mutation({}, ()=>run()); export { __probe as probe }; export default defineConfig({});").unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert!(
        report["diagnostics"][0]["message"]
            .as_str()
            .unwrap()
            .contains("own name"),
        "{report}"
    );
}

/// `abilities.call` from "spacepress/server/wp": a locked ability and the app's own action are typed for the
/// compiler and for tsc (sp/_generated/db.d.ts), and the compiled handler calls `Call::run` with the input as
/// a JS value, using the typed result. `Call::run` itself runs on WordPress in tests/php/abilities_test.php.
#[test]
fn wordpress_abilities_are_typed_from_the_lock_and_the_schema() {
    let tmp = tempfile::tempdir().unwrap();
    let project = tmp.path().join("calls");
    copy_dir(&root().join("tests/fixtures/abilities-call"), &project);
    let content = build_wp(&project);
    let plugin = content.join("plugins/spacepress-app-calls/sp/app/functions.php");
    // Stand in for WordPress: record each call and answer as the ability would.
    let stub = tmp.path().join("call.php");
    std::fs::write(
        &stub,
        r#"<?php
        namespace SpacePress\Wp\Abilities;
        final class Call {
            public static array $seen = [];
            public static function run(string $name, mixed $input): mixed {
                self::$seen[] = [$name, \SpacePress\Js::jsonStringify($input)];
                return $name === 'acme/site-info' ? new \SpacePress\JsObject(['value' => 'first site']) : 'hi ada';
            }
        }"#,
    )
    .unwrap();
    let got = php(
        r#"
        require $argv[1]; require $argv[2]; require $argv[3];
        $out = \SpacePressApp\action__relay(new \SpacePress\JsObject(), new \SpacePress\JsObject(['who' => 'ada']));
        echo json_encode(['out' => \SpacePress\Js::jsonTree($out), 'seen' => \SpacePress\Wp\Abilities\Call::$seen]);
    "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &stub,
            &plugin,
        ],
    );
    assert_eq!(
        got,
        json!({"out": {"name": "FIRST SITE", "own": "hi ada"},
            "seen": [["acme/site-info", "{\"field\":\"name\"}"], ["calls/greet", "{\"who\":\"ada\"}"]]})
    );
    std::fs::write(
        project.join("tsconfig.json"),
        serde_json::to_vec(&json!({
            "compilerOptions": {
                "strict": true, "noEmit": true, "target": "ES2022", "module": "ESNext", "moduleResolution": "bundler", "types": [],
                "paths": { "spacepress": [root().join("types/spacepress/index.d.ts")], "spacepress/server": [root().join("types/spacepress/server.d.ts")], "spacepress/server/wp": [root().join("types/spacepress/server-wp.d.ts")] }
            },
            "files": ["spacepress.config.ts", "sp/_generated/db.d.ts"]
        }))
        .unwrap(),
    )
    .unwrap();
    let tsc = || {
        Command::new(std::env::var_os("TSC").unwrap_or_else(|| "tsc".into()))
            .arg("--project")
            .arg(project.join("tsconfig.json"))
            .output()
            .expect("tsc (or TSC) must be installed")
    };
    let out = tsc();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
    // tsc refuses the same wrong input the compiler refuses.
    let config = std::fs::read_to_string(project.join("spacepress.config.ts")).unwrap();
    std::fs::write(
        project.join("spacepress.config.ts"),
        config.replace("field: \"name\"", "field: \"title\""),
    )
    .unwrap();
    let out = tsc();
    assert!(
        String::from_utf8_lossy(&out.stdout)
            .contains("Type '\"title\"' is not assignable to type '\"name\" | \"url\"'")
    );
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &to.join(entry.file_name()));
        } else {
            std::fs::copy(entry.path(), to.join(entry.file_name())).unwrap();
        }
    }
}

/// An app with no registries in `defineConfig` (docs/spec/spec.md §1.1): `notes` and `like` register
/// from their exports under `sp/`, `like` reaches `notes` through `"spacepress/server/db"`, and on an
/// in-process WordPress the action's write lands in the table the export declared.
#[test]
fn exported_kinds_and_actions_register_by_name_and_run() {
    let tmp = tempfile::tempdir().unwrap();
    let project = tmp.path().join("exports");
    copy_dir(&root().join("tests/fixtures/exports"), &project);
    let content = build_wp(&project);
    let out = Command::new("php")
        .args(["-d", "memory_limit=512M"])
        .arg(root().join("tests/php/wp.php"))
        .arg("eval")
        .arg(&content)
        .arg(
            r#"
            $row = $app->db->insert('notes', ['title' => 'SpacePress'], true)[0];
            $first = $wp->call('POST', '/actions/like', ['id' => $row['id']]);
            $second = $wp->call('POST', '/actions/like', ['id' => $row['id']]);
            $stored = $app->db->findFirst('notes', ['where' => ['id' => $row['id']]]);
            echo json_encode([$first[0], $first[1], $second[1], $stored['likes']]), "
";
            "#,
        )
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let text = String::from_utf8_lossy(&out.stdout);
    let got: Value = serde_json::from_str(text.lines().next_back().unwrap()).unwrap();
    assert_eq!(got, json!([200, 1, 2, 2]));
}

/// `wp-hooks/` on an in-process WordPress, through the built plugin: one hook's files apply in
/// file-name order, a `priority` export moves one, a throwing filter hands back its input, and an
/// action reads the typed WP_Post view (its throw is logged, the save goes on).
#[test]
fn wp_hooks_register_in_file_order_with_their_priorities() {
    let tmp = tempfile::tempdir().unwrap();
    let project = tmp.path().join("hooks");
    copy_dir(&root().join("tests/fixtures/wp-hooks"), &project);
    let content = build_wp(&project);
    let out = Command::new("php")
        .args(["-d", "memory_limit=512M"])
        .arg(root().join("tests/php/wp.php"))
        .arg("eval")
        .arg(&content)
        .arg(
            r#"
            $log = tempnam(sys_get_temp_dir(), 'spacepress-hooks');
            ini_set('error_log', $log);
            $content = apply_filters('the_content', "  body  ");
            $title = apply_filters('the_title', 'Kept', 7);
            $id = wp_insert_post(['post_title' => 'Draft one', 'post_status' => 'draft', 'post_type' => 'post']);
            $errors = array_values(array_filter(explode("\n", (string) file_get_contents($log)), fn ($l) => str_contains($l, 'wp hook ')));
            echo json_encode(['content' => $content, 'title' => $title, 'saved' => $id > 0,
                'errors' => array_map(fn ($l) => preg_replace('/^\[[^\]]*\] /', '', $l), $errors)]), "\n";
            "#,
        )
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let text = String::from_utf8_lossy(&out.stdout);
    let got: Value = serde_json::from_str(text.lines().next_back().unwrap()).unwrap();
    assert_eq!(
        got,
        json!({
            // early trims at 5, core's wpautop (also at 10, registered first) wraps, then badge, then frame.
            "content": "<div><p>body</p>\n[a]</div>",
            "title": "Kept",
            "saved": true,
            "errors": [
                "[spacepress] wp hook the_title: SpacePress\\JsError: broken title filter",
                "[spacepress] wp hook save_post: SpacePress\\JsError: saw Draft one #true",
            ],
        })
    );
}

/// WordPress functions from "spacepress/server/wp" on an in-process WordPress, through the built plugin:
/// the action runs as the signed-in user, writes an option and a post, reads the post back as a
/// typed view, and a WP_Error from wp_insert_post is a thrown HttpError.
#[test]
fn wordpress_functions_run_as_the_signed_in_user() {
    let tmp = tempfile::tempdir().unwrap();
    let project = tmp.path().join("fns");
    copy_dir(&root().join("tests/fixtures/wp-functions"), &project);
    let content = build_wp(&project);
    let out = Command::new("php")
        .args(["-d", "memory_limit=512M"])
        .arg(root().join("tests/php/wp.php"))
        .arg("eval")
        .arg(&content)
        .arg(
            r#"
            $run = function (string $title, ?string $as) use ($wp) {
                [$status, $data] = $wp->call('POST', '/actions/note', ['title' => $title], $as);
                return [$status, $data];
            };
            echo json_encode([
                'editor' => $run('Fish & <chips>', 'editor'),
                'subscriber' => $run('Nope', 'subscriber'),
                'empty' => $run('', 'editor'),
                'option' => get_option('fns_last_note'),
            ]), "\n";
            "#,
        )
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let text = String::from_utf8_lossy(&out.stdout);
    let got: Value = serde_json::from_str(text.lines().next_back().unwrap()).unwrap();
    let editor = &got["editor"][1];
    assert_eq!(got["editor"][0], 200, "{got}");
    assert_eq!(editor["allowed"], true);
    assert!(editor["id"].as_i64().unwrap() > 0);
    assert_eq!(editor["title"], "Fish &amp; &lt;chips&gt;");
    assert_eq!(editor["last"], "Fish & <chips>");
    // `get_userdata` and `get_permalink` answer "or false"; both were narrowed to their values.
    assert_eq!(editor["author"], "editor");
    assert_eq!(editor["linked"], true);
    assert_eq!(got["subscriber"], json!([200, {"allowed": false}]));
    // An empty post is WordPress's `empty_content` WP_Error: 422 with its code; the option written
    // before it rolled back with the action's transaction.
    assert_eq!(got["empty"][0], 422);
    assert_eq!(got["empty"][1]["code"], "empty_content");
    assert_eq!(got["option"], "Fish & <chips>");
}

/// The compiler's own-app ability types and the runtime's registered abilities come from the same
/// schema; this runs both and compares names, input properties and required inputs, so a new
/// operation in runtime/SpacePress/Wp/Abilities/Register.php can't go untyped.
#[test]
fn wordpress_own_abilities_match_the_registered_ones() {
    let tmp = tempfile::tempdir().unwrap();
    let project = tmp.path().join("own");
    copy_dir(&root().join("tests/fixtures/abilities-own"), &project);
    let content = build_wp(&project);
    let program = spacepress::loader::load(&project.join("spacepress.config.ts")).unwrap();
    let built = spacepress::pipeline::build(
        &project,
        &program,
        || Ok(spacepress::pipeline::Previous::none()),
        |_| None,
    )
    .unwrap();
    let compiled: Value = serde_json::to_value(spacepress::wordpress::abilities::own_inputs(&built.schema)).unwrap();
    let out = Command::new("php")
        .args(["-d", "memory_limit=512M"])
        .arg(root().join("tests/php/wp.php"))
        .arg("eval")
        .arg(&content)
        .arg(
            r#"
            $out = [];
            foreach (\SpacePress\Wp\Abilities\Register::operations() as $op) {
                $keys = array_map('strval', array_keys($op['input']['properties'] ?? []));
                $required = array_map('strval', $op['input']['required'] ?? []);
                sort($keys);
                sort($required);
                $out[$op['name']] = [$keys, $required];
            }
            ksort($out);
            echo json_encode($out), "\n";
            "#,
        )
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let registered: Value =
        serde_json::from_str(String::from_utf8_lossy(&out.stdout).lines().next_back().unwrap()).unwrap();
    // Both include `-revisions`, the sync trio, the auth create's `password` and the agent job.
    assert!(
        registered["own/notes-revisions"].is_array()
            && registered["own/guides-stage-block"][1] == serde_json::json!(["_rev", "block", "id", "path"])
            && registered["own/members-create"][0].to_string().contains("password")
    );
    assert_eq!(compiled, registered);
}

/// Language constructs live Zero 0.8 apps use (first#138). Each `tests/differential/language/*.ts`
/// is an app whose every action gives byte-identical JSON under Node and as compiled PHP. Files
/// beside it (untyped `.mjs` helpers) are copied with it.
/// A helper, class, namespace receiver or captured collection that SpacePress refuses is reported
/// wherever it is first compiled: in a sibling method that reads `this`, in an `if`, a ternary or
/// a `for await` array, or behind an `instanceof` check. The checks that type a branch never leave
/// it registered without code, so the build never calls a function PHP never got.
#[test]
fn a_refusal_inside_a_helper_or_class_is_reported_wherever_it_is_first_compiled() {
    let first = "function first(xs: number[]): number { return xs[0]! + Math.abs(1, 2); }";
    let boxed = "class Box { constructor(public v: number) {} top(xs: number[]): number { return xs[0]! + Math.abs(1, 2) + this.v; } }";
    let refused = "unsupported overload of `Math.abs`";
    for (declarations, handler, message) in [
        (
            first,
            "() => ({ a() { return first([1, 3, 2]) + this.b(); }, b() { return this.n; }, n: 1 }).a()",
            refused,
        ),
        (
            boxed,
            "() => ({ a() { return new Box(1).top([1, 3, 2]) + this.b(); }, b() { return this.n; }, n: 1 }).a()",
            refused,
        ),
        (first, "() => { if (first([1, 3, 2])) return 1; return 0; }", refused),
        (
            first,
            "async () => { let n = 0; for await (const v of [first([1, 3, 2])]) n += v; return n; }",
            refused,
        ),
        (first, "() => (first([1, 3, 2]) ? 1 : 0)", refused),
        (
            first,
            "() => ({ a() { if (first([1, 3, 2])) return this.n; return 0; }, n: 1 }).a()",
            refused,
        ),
        (
            boxed,
            "() => { const u: unknown = JSON.parse(\"1\"); if (u instanceof Box) return 1; return 0; }",
            refused,
        ),
        (
            format!("{boxed} function h(): number {{ return new Box(1).v; }}").as_str(),
            "() => { if (h()) return 1; return 0; }",
            refused,
        ),
        (
            "function bad(): number { return Math.abs(1, 2); } const ns = { n: 1, get(this: { n: number }): number { return this.n; }, bad };",
            "() => { if (ns.get()) return 1; return 0; }",
            refused,
        ),
        (
            "const m = new Map([[\"a\", () => 1]]);",
            "() => { if (m.get(\"a\")) return 1; return 0; }",
            "captured data contains a function, which can't be used in PHP",
        ),
        // A module-level literal whose method reads `this` is built whole in PHP, so a member the
        // method never reads is still compiled, and its refusal is reported, not dropped.
        (
            "class K { m(xs: number[]): number { return xs[0]! + Math.abs(1, 2); } } const api = { K, n: 1, f() { return this.n; } };",
            "() => [api.f(), new K().m([1, 3, 2])]",
            refused,
        ),
        (
            "const api = { m: new Map([[1, () => 2]]), n: 1, f() { return this.n; } };",
            "() => api.f()",
            "captured data contains a function, which can't be used in PHP",
        ),
        (
            "class Box { constructor(public v: number) {} m(): number { return h().v; } ok(): boolean { return true; } top(xs: number[]): number { return xs[0]! + Math.abs(1, 2); } } function h(): Box { return new Box(1); }",
            "() => { const u: unknown = JSON.parse(\"1\"); if (u instanceof Box && h().ok()) return 1; return 0; }",
            refused,
        ),
        (
            "class Box { constructor(public v: number) {} m(): number { return new Tag().of(this); } ok(): boolean { return true; } top(xs: number[]): number { return xs[0]! + Math.abs(1, 2); } } class Tag { of(b: Box): number { return b.v; } box(): Box | null { return null; } } function t(): Tag { return new Tag(); }",
            "() => { const u: unknown = JSON.parse(\"1\"); if (u instanceof Box && t().box()!.ok()) return 1; return 0; }",
            refused,
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!("import {{ defineConfig, mutation }} from 'spacepress';\n{declarations}\nconst __probe = mutation({{}}, {handler}); export {{ __probe as probe }}; export default defineConfig({{}});\n"),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{handler}: {report}");
        assert!(
            report["diagnostics"][0]["message"].as_str().unwrap().contains(message),
            "{handler}: {report}"
        );
    }
}

/// An object literal's method that reads `this` is typed after the other properties, so a later
/// property or spread with its key must win: calling the replaced method is refused, as Node
/// would throw.
#[test]
fn a_method_replaced_by_a_later_property_is_not_callable() {
    for body in [
        "({ f() { return this.x; }, ...{ f: 1 }, x: 1 }).f()",
        "({ f() { return this.x; }, f: 1, x: 1 }).f()",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!("import {{ defineConfig, mutation }} from 'spacepress';\nconst __probe = mutation({{}}, () => {body}); export {{ __probe as probe }}; export default defineConfig({{}});\n"),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{body}: {report}");
        assert_eq!(
            report["diagnostics"][0]["message"], "number isn't a function",
            "{body}: {report}"
        );
    }
}

#[test]
fn compiler_followups_preserve_spread_receivers_and_class_narrowing_in_php() {
    let cases = [
        (
            "function maybeA(present: boolean): { a?: number } { return present ? { a: 7 } : {}; }",
            "{ const absent = { a: 's', ...maybeA(false) }; const present = { a: 's', ...maybeA(true) }; return [Number(absent.a ?? 0), Number(present.a ?? 0)]; }",
            json!([null, 7]),
        ),
        (
            "function maybeF(present: boolean): { f?: () => number } { return present ? { f: () => 9 } : {}; }",
            "{ const absent: { n: number; f: (() => number) | undefined } = { n: 2, f() { return this.n; }, ...maybeF(false) }; const present = { n: 2, f() { return this.n; }, ...maybeF(true) }; const f = absent.f; const g = present.f; return [f ? f.call(absent) : 0, g ? g() : 0]; }",
            json!([2, 9]),
        ),
        (
            "class Box { constructor(public n: number) {} top(): number { return makeBox().n; } } function makeBox(): Box { return new Box(4); }",
            "{ const value = makeBox().top(); const u: unknown = new Box(4); const both = u instanceof Box && u.top() === value; if (u instanceof Box) return [value, both, u.top()]; return []; }",
            json!([4, true, 4]),
        ),
        (
            "const captured = { a() { const self = this; return self.n; }, b() { return this.a(); }, c() { const self = this; return self.a(); }, n: 3 };",
            "{ const inline = { a() { const self = this; return self.n; }, b() { return this.a(); }, c() { const self = this; return self.a(); }, n: 4 }; return [captured.a(), captured.b(), captured.c(), inline.a(), inline.b(), inline.c()]; }",
            json!([3, 3, 3, 4, 4, 4]),
        ),
    ];
    let project = tempfile::tempdir().unwrap();
    let mut source = String::from("import { defineConfig, mutation } from 'spacepress';\n");
    let mut expected = serde_json::Map::new();
    for (i, (declarations, body, result)) in cases.into_iter().enumerate() {
        source.push_str(&format!(
            "{declarations}\nexport const p{i} = mutation({{}}, () => {body});\n"
        ));
        expected.insert(format!("p{i}"), result);
    }
    for (i, (body, result)) in [
        (r#"return this["b"]();"#, json!(3)),
        (r#"return this?.["b"]();"#, json!(3)),
        ("const { b } = this; return b();", json!("undefined")),
        ("const self = this; return self.b();", json!(3)),
    ]
    .into_iter()
    .enumerate()
    {
        let sibling = if i == 2 {
            "return typeof this;"
        } else {
            "return this.n;"
        };
        let literal = format!("{{ a() {{ {body} }}, b() {{ {sibling} }}, n: 3 }}");
        source.push_str(&format!(
            "const api{i} = {literal};\nexport const receiver{i} = mutation({{}}, () => [api{i}.a(), ({literal}).a()]);\n"
        ));
        expected.insert(format!("receiver{i}"), json!([result, result]));
    }
    source.push_str("export default defineConfig({ name: 'compiler-followups' });\n");
    std::fs::write(project.path().join("spacepress.config.ts"), source).unwrap();
    let content = build_wp(project.path());
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $out = [];
        foreach ($schema['actions'] as $name => $action) {
            $fn = '\\SpacePressApp\\' . $action['handler'];
            $out[$name] = $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null]));
        }
        echo \SpacePress\Js::jsonStringify(new \SpacePress\JsObject($out));
        "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-compiler-followups/sp/app"),
        ],
    );
    assert_eq!(actual, Value::Object(expected));
}

#[test]
fn commonjs_whole_receiver_refusal_uses_the_source_name() {
    let project = tempfile::tempdir().unwrap();
    write_app(
        project.path().join("sp/api.cjs"),
        "exports.v = 1; exports.get = () => this;",
    )
    .unwrap();
    std::fs::write(
        project.path().join("spacepress.config.ts"),
        "import { defineConfig, mutation } from 'spacepress'; import api from './sp/api.cjs'; export const probe = mutation({}, () => api.get()); export default defineConfig({});",
    )
    .unwrap();
    let (out, report) = checked(project.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    let diagnostic = &report["diagnostics"][0];
    assert!(
        diagnostic["message"]
            .as_str()
            .unwrap()
            .starts_with("`this` holds functions"),
        "{diagnostic}"
    );
    assert!(
        diagnostic["help"].as_str().unwrap().contains("`this.get(...)`"),
        "{diagnostic}"
    );
    assert!(!report.to_string().contains("%commonjs-this"), "{report}");
}

#[test]
fn language_constructs_match_node_through_generated_php() {
    let dir = root().join("tests/differential/language");
    let mut apps: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "ts"))
        .collect();
    apps.sort();
    assert!(!apps.is_empty());
    for config in apps {
        let name = config.file_stem().unwrap().to_str().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        // The helper modules beside it, not the other cases: every module under sp/ registers
        // its exported actions (spec §1.1), so another case's file would add its actions here.
        let siblings: Vec<PathBuf> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| *path != config && path.extension().is_none_or(|ext| ext != "ts"))
            .collect();
        project_from(
            tmp.path(),
            &config,
            &siblings.iter().map(PathBuf::as_path).collect::<Vec<_>>(),
        );
        let node = Command::new("node")
            .arg(root().join("tests/differential/run-node.mjs"))
            .arg(&config)
            .output()
            .unwrap();
        assert!(
            node.status.success(),
            "{name}: {}",
            String::from_utf8_lossy(&node.stderr)
        );
        let node = String::from_utf8(node.stdout).unwrap();
        let expected: Value = serde_json::from_str(&node).unwrap();
        assert_eq!(expected["complete"], true);
        let cases = expected["cases"].as_object().unwrap();
        assert!(
            cases.values().all(|result| result.get("data").is_some()),
            "{name}: {expected}"
        );
        let content = build_wp(tmp.path());
        let runtime = content.join("plugins/spacepress-runtime/sp/bootstrap.php");
        let app = content.join(format!("plugins/spacepress-app-language-{name}/sp/app"));
        let out = Command::new("php")
            .arg("-r")
            .arg(
                r#"
            require $argv[1];
            $schema = require $argv[2] . '/schema.php';
            require $argv[2] . '/functions.php';
            $out = [];
            foreach ($schema['actions'] as $name => $action) {
                $fn = '\\SpacePressApp\\' . $action['handler'];
                try { $out[$name] = ['data' => \SpacePress\Seam::toWire($fn(new \SpacePress\JsObject()))]; }
                catch (\Throwable $e) { $out[$name] = ['error' => $e->getMessage()]; }
            }
            // Node lists a module's exports in name order (run-node.mjs reads them from the module).
            ksort($out, SORT_STRING);
            echo \SpacePress\Js::jsonStringify(['schema' => 'spacepress-differential', 'version' => 1, 'complete' => true, 'cases' => $out]);
        "#,
            )
            .arg(&runtime)
            .arg(&app)
            .output()
            .unwrap();
        assert!(out.status.success(), "{name}: {}", String::from_utf8_lossy(&out.stderr));
        assert!(
            out.stderr.is_empty(),
            "{name}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        let php = String::from_utf8(out.stdout).unwrap();
        let actual: Value = serde_json::from_str(&php).unwrap();
        for (case, want) in cases {
            assert_eq!(
                &actual["cases"][case], want,
                "{name}/{case}: compiled PHP differs from Node"
            );
        }
        assert_eq!(php, node, "{name}: the PHP envelope is not byte-identical to Node's");
    }
}

/// `process.platform` and `navigator.platform` are read when PHP runs, never decided on the build
/// machine: two builds of tests/differential/language/host-platform.ts emit the same PHP, and that
/// PHP answers with whatever `SpacePress\Host` reports on the server. A stand-in `SpacePress\Host` for a
/// Windows and a macOS server makes picomatch's `isWindows` flip without rebuilding.
#[test]
fn host_platform_is_read_on_the_server_not_the_build_machine() {
    let dir = root().join("tests/differential/language");
    let config = dir.join("host-platform.ts");
    let helpers = dir.join("host-platform-helpers.mjs");
    let builds: Vec<_> = (0..2)
        .map(|_| {
            let tmp = tempfile::tempdir().unwrap();
            project_from(tmp.path(), &config, &[helpers.as_path()]);
            let content = build_wp(tmp.path());
            let app = content.join("plugins/spacepress-app-language-host-platform/sp/app");
            let functions = std::fs::read(app.join("functions.php")).unwrap();
            (tmp, content, app, functions)
        })
        .collect();
    assert_eq!(builds[0].3, builds[1].3, "two builds emitted different PHP");
    let (_, content, app, _) = &builds[0];
    let runtime = content.join("plugins/spacepress-runtime/sp/bootstrap.php");
    let script = r#"
        namespace SpacePress { final class Host {
            public static function platform(): string { return getenv('FAKE_PLATFORM'); }
            public static function navigatorPlatform(): string { return getenv('FAKE_NAVIGATOR'); }
        } }
        namespace {
            require $argv[1];
            $schema = require $argv[2] . '/schema.php';
            require $argv[2] . '/functions.php';
            $out = [];
            foreach (['picomatch', 'platforms', 'typedPlatforms'] as $name) {
                $fn = '\\SpacePressApp\\' . $schema['actions'][$name]['handler'];
                $out[$name] = \SpacePress\Seam::toWire($fn(new \SpacePress\JsObject()));
            }
            echo json_encode($out);
        }
    "#;
    for (platform, navigator, windows) in [("win32", "Win32", true), ("darwin", "MacIntel", false)] {
        let out = Command::new("php")
            .args(["-r", script])
            .arg(&runtime)
            .arg(app)
            .env("FAKE_PLATFORM", platform)
            .env("FAKE_NAVIGATOR", navigator)
            .output()
            .unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let got: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(
            got,
            serde_json::json!({
                "picomatch": { "isWindows": windows, "type": "boolean" },
                "platforms": { "navigator": navigator, "process": platform },
                "typedPlatforms": { "navigator": navigator, "process": platform, "windows": windows },
            }),
            "{platform}"
        );
    }
}

#[test]
fn imported_javascript_navigator_user_agent_identifies_spacepress() {
    let project = tempfile::tempdir().unwrap();
    write_app(
        project.path().join("sp/agent.mjs"),
        r#"
const build = [navigator.userAgent, navigator.userAgent?.startsWith?.('Mozilla/5.0 ')];
export function read() {
  return [build, navigator.userAgent, navigator.userAgent?.startsWith?.('Space')];
}
"#,
    )
    .unwrap();
    std::fs::write(
        project.path().join("spacepress.config.ts"),
        r#"
import { defineConfig, mutation } from 'spacepress';
import { read } from './sp/agent.mjs';
export const probe = mutation({}, () => read());
export default defineConfig({ name: 'navigator-user-agent' });
"#,
    )
    .unwrap();
    let content = build_wp(project.path());
    let result = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
echo \SpacePress\Js::jsonStringify($fn());
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-navigator-user-agent/sp/app"),
        ],
    );
    assert_eq!(result, json!([["SpacePress", false], "SpacePress", true]));
}

/// Shared helpers must not copy every route's locals into each write event.
/// Also compare observable mutations through aliased records with Node.
#[test]
fn shared_helpers_keep_event_write_sets_linear_in_routes_and_php_equal_to_node() {
    let source = |routes: usize| {
        let mut source = String::from(
            r#"import { defineConfig, mutation } from "spacepress";
type Rec = { id: string; name: string | null; tags: string[]; meta: { note: string | null } };
type Ctx = { cache: { [k: string]: Rec } };
function load(ctx: Ctx, id: string): Rec {
  const found = ctx.cache[id];
  if (found) return found;
  const rec: Rec = { id, name: null, tags: [], meta: { note: null } };
  ctx.cache[id] = rec;
  return rec;
}
function label(r: Rec): string { return r.name ?? r.id; }
function tag(r: Rec, t: string): Rec { r.tags.push(t); return r; }
function note(r: Rec, s: string): void { r.meta.note = s; }
function merge(a: Rec, b: Rec): Rec { for (const t of b.tags) a.tags.push(t); if (b.name !== null) a.name = b.name; return a; }
"#,
        );
        for i in 0..routes {
            source.push_str(&format!(
                r#"export const r{i} = mutation({{ access: "anyone" }}, async (_ctx, {{ id }}: {{ id: string }}) => {{
  const ctx: Ctx = {{ cache: {{}} }};
  const a = load(ctx, id);
  const b = load(ctx, id + "{i}");
  tag(a, "x{i}");
  note(b, "n{i}");
  const m = merge(a, b);
  return {{ v: label(m), t: m.tags.length, n: m.meta.note ?? "none", a: a.meta.note ?? "none" }};
}});
"#
            ));
        }
        source.push_str("export default defineConfig({ name: \"shared\" });\n");
        source
    };
    if cfg!(debug_assertions) {
        let listed = |routes: usize| -> usize {
            let tmp = tempfile::tempdir().unwrap();
            write_app(tmp.path().join("spacepress.config.ts"), source(routes)).unwrap();
            let dump = tmp.path().join("effects.txt");
            let out = first()
                .args(["check", "--json"])
                .arg(tmp.path())
                .env("SP_DEBUG_EFFECTS", &dump)
                .output()
                .unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
            // `write_events <event> <count>` gives each event's listed places.
            std::fs::read_to_string(dump)
                .expect("debug builds dump the solved effects")
                .lines()
                .filter_map(|line| line.strip_prefix("write_events "))
                .filter_map(|rest| rest.split_once(' ')?.1.parse::<usize>().ok())
                .sum()
        };
        let (small, large) = (listed(20), listed(40));
        assert!(small > 0 && large > 0, "missing write events in the effects dump");
        assert!(
            large <= 5 * small / 2,
            "event write sets grow faster than routes: {small} places at 20 routes, {large} at 40"
        );
    }

    let tmp = tempfile::tempdir().unwrap();
    write_app(tmp.path().join("spacepress.config.ts"), source(3)).unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$out = [];
foreach (['r0', 'r1', 'r2'] as $name) {
    $input = new \SpacePress\JsObject();
    $input->p['id'] = 'k';
    $fn = '\\SpacePressApp\\' . $schema['actions'][$name]['handler'];
    $out[] = json_decode(\SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), $input)));
}
echo json_encode($out);
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-shared/sp/app"),
        ],
    );
    // Node runs the same routes: the config with its types stripped, in plain JavaScript.
    let javascript = format!(
        "const mutation = (_options, handler) => handler; const defineConfig = (config) => config;\n{}\nconst routes = [r0, r1, r2]; const results = []; for (const route of routes) results.push(await route({{}}, {{ id: 'k' }})); process.stdout.write(JSON.stringify(results));",
        source(3)
            .lines()
            .filter(|line| !line.starts_with("import ")
                && !line.starts_with("type ")
                && !line.starts_with("export default"))
            .collect::<Vec<_>>()
            .join("\n")
            .replace("export const", "const")
    );
    let node = Command::new("node")
        .args(["--experimental-strip-types", "--input-type=module-typescript", "-e"])
        .arg(&javascript)
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    assert_eq!(actual, expected);
}

/// A helper clears a field of the object an earlier call returned. The write happens in another
/// function, through a module-level map, so the reading function's write set only lists the
/// field because the returned object escaped. If that invalidation were lost, `b.v` would stay
/// narrowed to `string`, the optional chain would compile to a direct `mb_strtoupper` call, and
/// PHP would throw on `null` where JavaScript returns "missing".
#[test]
fn a_helper_clearing_a_returned_objects_field_keeps_the_optional_chain() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: string | null };
const cache = new Map<string, Box>([["x", { v: "yes" }]]);
function get(): Box { return cache.get("x")!; }
function clear() {
  const q: Box = cache.get("x")!;
  q.v = null;
}
function read(): string {
  const b = get();
  if (b.v !== null) {
    clear();
    return b.v?.toUpperCase() ?? "missing";
  }
  return "missing";
}
export const run = mutation({ access: "anyone" }, async () => ({ v: read() }));
export default defineConfig({ name: "cleared" });
"#,
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$fn = '\\SpacePressApp\\' . $schema['actions']['run']['handler'];
echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), new \SpacePress\JsObject()));
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-cleared/sp/app"),
        ],
    );
    assert_eq!(actual, json!({ "v": "missing" }));
}

/// Twelve objects that point at each other through six fields, then twelve member writes through
/// them. Every write reaches every object below every short field path, and alias expansion
/// within one pass once grew an event's place set to millions of places before the end-of-pass
/// widening check could see it: on this program the previous solver took more than 90 s and
/// 2.9 GB in a debug build. The solver now numbers each place once and widens a binding whose group
/// runs away inside a pass (docs/decisions/2026-11-12-effects-event-scale.md). Debug builds count
/// path projections (`SP_DEBUG_EFFECTS_WORK`); the solve must stay a small multiple of its
/// result, widen the same bindings on every run, and the PHP must compute what Node computes.
#[test]
fn effects_on_an_object_graph_stay_bounded_and_keep_php_equal_to_node() {
    let tmp = tempfile::tempdir().unwrap();
    let nodes = 12;
    let fields = ["a", "b", "c", "d", "e", "f"];
    let mut body = String::from("export function run(input) {\n  const nodes = [];\n");
    for i in 0..nodes {
        body.push_str(&format!(
            "  const n{i} = {{ id: {i}, label: input }};\n  nodes.push(n{i});\n"
        ));
    }
    for i in 0..nodes {
        for (j, field) in fields.iter().enumerate() {
            body.push_str(&format!("  n{i}.{field} = n{};\n", (i * 3 + j + 1) % nodes));
        }
    }
    for i in 0..nodes {
        body.push_str(&format!("  n{i}.{}.label = input + '{i}';\n", fields[i % fields.len()]));
    }
    body.push_str(
        "  let out = '';
  for (const n of nodes) out += n.id + ':' + n.a.label + n.b.id + n.c.d.label + ',';
  return out;
}
",
    );
    std::fs::create_dir(tmp.path().join("sp")).unwrap();
    std::fs::write(tmp.path().join("sp/run.mjs"), body).unwrap();
    std::fs::write(tmp.path().join("package.json"), r#"{"type":"module"}"#).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
import { run } from "./sp/run.mjs";
const __a = mutation({ access: "anyone" }, async (_ctx, input: { s: string }) => { return { v: run(input.s) }; }); export { __a as a }; export default defineConfig({ name: "graph" });
"#,
    )
    .unwrap();

    if cfg!(debug_assertions) {
        let solve = |run: usize| {
            let dump = tmp.path().join(format!("effects-{run}.txt"));
            let work = tmp.path().join(format!("work-{run}.txt"));
            let out = first()
                .args(["check", "--json"])
                .arg(tmp.path())
                .env("SP_DEBUG_EFFECTS", &dump)
                .env("SP_DEBUG_EFFECTS_WORK", &work)
                .output()
                .unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
            (
                std::fs::read_to_string(dump).expect("debug builds dump the solved effects"),
                std::fs::read_to_string(work).expect("debug builds record the solver's work"),
            )
        };
        let (dump, work) = solve(0);
        let field = |name: &str| -> u64 {
            work.split_whitespace()
                .find_map(|part| part.strip_prefix(name)?.strip_prefix('='))
                .and_then(|n| n.parse().ok())
                .unwrap_or_else(|| panic!("{name} in {work:?}"))
        };
        let (projections, facts) = (field("projections"), field("facts"));
        assert!(
            dump.lines().any(|line| line.starts_with("widened ")),
            "the program no longer reaches widening"
        );
        // The previous solver made 41M projections here for 28K facts at 8 nodes, and did not
        // finish within 90 s at 12.
        assert!(
            projections < 5 * facts && facts < 200_000,
            "the effects solver runs away: {projections} projections for {facts} facts"
        );
        assert_eq!(dump, solve(1).0, "the widened effects depend on the run");
    }

    let inputs = ["", "x", "a b"];
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args(["--input-type=module", "-e"])
        .arg(format!(
            "import {{ run }} from './sp/run.mjs'; process.stdout.write(JSON.stringify({}.map(s => ({{ v: run(s) }}))));",
            serde_json::to_string(&inputs).unwrap()
        ))
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        &format!(
            r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$fn = '\\SpacePressApp\\' . $schema['actions']['a']['handler'];
$out = [];
foreach (json_decode('{}') as $s) {{
    $input = new \SpacePress\JsObject();
    $input->p['s'] = $s;
    $out[] = json_decode(\SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), $input)));
}}
echo json_encode($out);
"#,
            serde_json::to_string(&inputs).unwrap()
        ),
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-graph/sp/app"),
        ],
    );
    assert_eq!(actual, expected);
}

#[test]
fn generated_php_preserves_mutations_through_shared_typed_objects() {
    let project = tempfile::tempdir().unwrap();
    let mut source = String::from(
        r#"import { defineConfig, mutation } from "spacepress";
export const aliasGraph = mutation({ access: "admin" }, async (_ctx, { label }: { label: string }) => {
  const tag: 0 = 0;
  const leaf = { label, count: 1, tag };
"#,
    );
    let mut child = "leaf".to_string();
    for layer in 0..4 {
        let parent = format!("layer{layer}");
        let fields = ["a", "b", "c", "d", "e", "f"].map(|field| format!("{field}: {child}"));
        source.push_str(&format!("  const {parent} = {{ {} }};\n", fields.join(", ")));
        child = parent;
    }
    source.push_str(
        r#"  for (let i = 0; i < 1; i++) {
    layer3.a.a.a.a.count += 2;
    const stable: 0 = layer3.f.f.f.f.tag;
  }
  return { label: layer3.f.f.f.f.label, count: layer3.f.f.f.f.count };
});
export default defineConfig({ name: "typed-alias-graph" });
"#,
    );
    write_app(project.path().join("spacepress.config.ts"), source).unwrap();
    let dump = project.path().join("effects.txt");
    let out = first()
        .arg("build")
        .arg(project.path())
        .env("SP_DEBUG_EFFECTS", &dump)
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    if cfg!(debug_assertions) {
        let effects = std::fs::read_to_string(dump).expect("debug builds dump the solved effects");
        assert!(
            effects.lines().any(|line| line.starts_with("widened ")),
            "the typed object graph no longer reaches widening"
        );
    }
    let content = project.path().join("sp/dist/wp-content");
    let result = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$handler = '\\SpacePressApp\\' . $schema['actions']['aliasGraph']['handler'];
$input = new \SpacePress\JsObject();
$input->p['label'] = 'shared';
echo \SpacePress\Js::jsonStringify($handler(new \SpacePress\JsObject(), $input));
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-typed-alias-graph/sp/app"),
        ],
    );
    assert_eq!(result, json!({ "label": "shared", "count": 3 }));
}

/// Chained calls passing bare identifiers to a shared helper used to merge every caller's
/// arguments into one undirected alias clique and mark every call as an unknown call, growing
/// effect facts quadratically (`total_calls * bare_ident_args`) and exhausting wasm32's 4 GiB
/// memory ceiling. Per-function alias summaries and known-callee tracking must keep both facts
/// and projections linear in the number of functions while preserving mutation effects through
/// helpers that return or store an aliased parameter.
#[test]
fn chained_bare_identifier_calls_stay_linear_and_preserve_helper_aliases() {
    let chained = |num_fns: usize, chain_len: usize| -> String {
        let mut source = String::from(
            r#"import { defineConfig, mutation } from "spacepress";
function step(x: number): number { return x + 1; }
"#,
        );
        for i in 0..num_fns {
            source.push_str(&format!("function fn{i}(x0: number): number {{\n"));
            for j in 1..=chain_len {
                source.push_str(&format!("  const x{j} = step(x{});\n", j - 1));
            }
            source.push_str(&format!("  return x{chain_len};\n}}\n"));
        }
        source.push_str(
            "export const run = mutation({ access: \"admin\" }, async (_ctx, { n }: { n: number }) => {\n  let total = 0;\n",
        );
        for i in 0..num_fns {
            source.push_str(&format!("  total += fn{i}(n + {i});\n"));
        }
        source.push_str("  return { total };\n});\nexport default defineConfig({ name: \"chained-calls\" });\n");
        source
    };

    let measure = |num_fns: usize| -> (u64, u64) {
        let project = tempfile::tempdir().unwrap();
        let work = project.path().join("work.txt");
        write_app(project.path().join("spacepress.config.ts"), chained(num_fns, 8)).unwrap();
        let out = first()
            .args(["check", "--json"])
            .arg(project.path())
            .env("SP_DEBUG_EFFECTS_WORK", &work)
            .output()
            .unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
        if cfg!(debug_assertions) {
            let text = std::fs::read_to_string(&work).expect("debug builds record solver work");
            let field = |name: &str| -> u64 {
                text.split_whitespace()
                    .find_map(|part| part.strip_prefix(name)?.strip_prefix('='))
                    .and_then(|n| n.parse().ok())
                    .unwrap_or_else(|| panic!("{name} in {text:?}"))
            };
            (field("projections"), field("facts"))
        } else {
            (0, 0)
        }
    };

    let (proj_200, facts_200) = measure(200);
    let (proj_400, facts_400) = measure(400);
    if cfg!(debug_assertions) {
        assert!(
            facts_400 < 200_000 && proj_400 < 100_000,
            "chained bare-identifier calls blew up: 400x8 used {proj_400} projections and {facts_400} facts"
        );
        assert!(
            facts_400 <= 3 * facts_200 && proj_400 <= 3 * proj_200,
            "chained bare-identifier calls grew superlinearly: 200x8=({proj_200}, {facts_200}) vs 400x8=({proj_400}, {facts_400})"
        );
    }

    // Doubling pure helper calls within a single owner must also stay linear in solver facts.
    let single_owner = |call_count: usize| -> String {
        let mut source = String::from(
            r#"import { defineConfig, mutation } from "spacepress";
function step(x: number): number { return x + 1; }
export const run = mutation({ access: "admin" }, async (_ctx, { n }: { n: number }) => {
  const x0 = n;
"#,
        );
        for i in 1..=call_count {
            source.push_str(&format!("  const x{i} = step(x{});\n", i - 1));
        }
        source.push_str(&format!(
            "  return {{ total: x{call_count} }};\n}});\nexport default defineConfig({{ name: \"single-owner\" }});\n"
        ));
        source
    };
    let measure_single_owner = |call_count: usize| -> (u64, u64) {
        let project = tempfile::tempdir().unwrap();
        let work = project.path().join("work.txt");
        write_app(project.path().join("spacepress.config.ts"), single_owner(call_count)).unwrap();
        let out = first()
            .args(["check", "--json"])
            .arg(project.path())
            .env("SP_DEBUG_EFFECTS_WORK", &work)
            .output()
            .unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
        if cfg!(debug_assertions) {
            let text = std::fs::read_to_string(&work).expect("debug builds record solver work");
            let field = |name: &str| -> u64 {
                text.split_whitespace()
                    .find_map(|part| part.strip_prefix(name)?.strip_prefix('='))
                    .and_then(|n| n.parse().ok())
                    .unwrap_or_else(|| panic!("{name} in {text:?}"))
            };
            (field("projections"), field("facts"))
        } else {
            (0, 0)
        }
    };
    let (single_proj_100, single_facts_100) = measure_single_owner(100);
    let (single_proj_200, single_facts_200) = measure_single_owner(200);
    if cfg!(debug_assertions) {
        assert!(
            single_facts_200 < 20_000 && single_proj_200 < 20_000,
            "single-owner chained calls blew up: 200 calls used {single_proj_200} projections and {single_facts_200} facts"
        );
        assert!(
            single_facts_200 <= 3 * single_facts_100.max(1) && single_proj_200 <= 3 * single_proj_100.max(1),
            "single-owner chained calls grew superlinearly: 100=({single_proj_100}, {single_facts_100}) vs 200=({single_proj_200}, {single_facts_200})"
        );
    }

    // Realistic app shape with classes, field writes, property reads, shared object helpers,
    // and method calls must also scale linearly in solver facts (not quadratically across handlers).
    let realistic = |num_handlers: usize, num_helpers: usize| -> String {
        let mut source = String::from(
            r#"import { defineConfig, mutation } from "spacepress";
type Item = { id: number; label: string; count: number | null };
class Logger { prefix = "app"; format(s: string) { return this.prefix + ":" + s; } }
"#,
        );
        for h in 0..num_helpers {
            source.push_str(&format!(
                "function helper{h}(x: Item): Item {{ return {{ id: x.id + {h}, label: x.label, count: x.count }}; }}\n"
            ));
        }
        for i in 0..num_handlers {
            let h0 = i % num_helpers;
            let h1 = (i + 1) % num_helpers;
            source.push_str(&format!(
                r#"export const action{i} = mutation({{ access: "admin" }}, async (_ctx, {{ id, label }}: {{ id: number; label: string }}) => {{
  const logger = new Logger();
  const base: Item = {{ id, label, count: 1 }};
  const a = helper{h0}(base);
  const b = helper{h1}(a);
  b.count = 2;
  const tag = logger.format(b.label);
  return {{ id: b.id, tag, count: b.count }};
}});
"#
            ));
        }
        source.push_str("export default defineConfig({ name: \"realistic-handlers\" });\n");
        source
    };
    let measure_realistic = |num_handlers: usize| -> (u64, u64) {
        let project = tempfile::tempdir().unwrap();
        let work = project.path().join("work.txt");
        write_app(project.path().join("spacepress.config.ts"), realistic(num_handlers, 10)).unwrap();
        let out = first()
            .args(["check", "--json"])
            .arg(project.path())
            .env("SP_DEBUG_EFFECTS_WORK", &work)
            .output()
            .unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
        if cfg!(debug_assertions) {
            let text = std::fs::read_to_string(&work).expect("debug builds record solver work");
            let field = |name: &str| -> u64 {
                text.split_whitespace()
                    .find_map(|part| part.strip_prefix(name)?.strip_prefix('='))
                    .and_then(|n| n.parse().ok())
                    .unwrap_or_else(|| panic!("{name} in {text:?}"))
            };
            (field("projections"), field("facts"))
        } else {
            (0, 0)
        }
    };
    let (real_proj_50, real_facts_50) = measure_realistic(50);
    let (real_proj_100, real_facts_100) = measure_realistic(100);
    if cfg!(debug_assertions) {
        assert!(
            real_facts_100 < 100_000 && real_proj_100 < 100_000,
            "realistic app blew up: 100 handlers used {real_proj_100} projections and {real_facts_100} facts"
        );
        assert!(
            real_facts_100 <= 3 * real_facts_50.max(1) && real_proj_100 <= 3 * real_proj_50.max(1),
            "realistic app grew superlinearly: 50=({real_proj_50}, {real_facts_50}) vs 100=({real_proj_100}, {real_facts_100})"
        );
    }

    // Soundness check: a helper that returns or stores a parameter still propagates mutations
    // back to the caller's argument.
    let sound = tempfile::tempdir().unwrap();
    write_app(
        sound.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
function id(p: { count: number }): { count: number } { return p; }
function store(p: { count: number }, box: { v: { count: number } | null }): void { box.v = p; }
export const aliases = mutation({ access: "admin" }, async () => {
  const a = { count: 1 };
  const b = id(a);
  b.count += 2;
  const c = { count: 10 };
  const box: { v: { count: number } | null } = { v: null };
  store(c, box);
  if (box.v !== null) {
    box.v.count += 5;
  }
  return { a: a.count, c: c.count };
});
export default defineConfig({ name: "helper-aliases" });
"#,
    )
    .unwrap();
    let content = build_wp(sound.path());
    let result = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$handler = '\\SpacePressApp\\' . $schema['actions']['aliases']['handler'];
echo \SpacePress\Js::jsonStringify($handler(new \SpacePress\JsObject(), new \SpacePress\JsObject()));
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-helper-aliases/sp/app"),
        ],
    );
    assert_eq!(result, json!({ "a": 3, "c": 15 }));

    // Soundness checks: each of these mutations must widen `count` past `0 | 1` so the
    // compiler rejects the narrow `0 | 1` return type instead of emitting an unsound client.
    let mut long_chain =
        String::from("function longId(p: { count: number }): { inner: { count: number } } {\n  const v0 = p;\n");
    for i in 1..=1100 {
        long_chain.push_str(&format!("  const v{i} = v{};\n", i - 1));
    }
    long_chain.push_str("  return { inner: v1100 };\n}\n");
    let rejected_cases: [(&str, String); 37] = [
        (
            "aliased-two-args",
            r#"import { defineConfig, mutation } from "spacepress";
function bumpAndRead(a: { count: number }, b: { count: 0 | 1 }): 0 | 1 {
  a.count++;
  return b.count;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const o: { count: 0 | 1 } = { count: 1 };
  const q = o;
  return bumpAndRead(o, q);
});
export default defineConfig({ name: "s1" });
"#
            .to_string(),
        ),
        (
            "single-arg-internal-alias",
            r#"import { defineConfig, mutation } from "spacepress";
function bumpPair(p: { left: { count: number }; right: { count: 0 | 1 } }): 0 | 1 {
  p.left.count++;
  return p.right.count;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: { count: 0 | 1 } = { count: 1 };
  return bumpPair({ left: x, right: x });
});
export default defineConfig({ name: "s1b" });
"#
            .to_string(),
        ),
        (
            "returned-closure-capture",
            r#"import { defineConfig, mutation } from "spacepress";
function make(a: { count: number }): () => void {
  return () => { a.count++; };
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const o = { count: 1 };
  const run = make(o);
  run();
  return o.count;
});
export default defineConfig({ name: "s2" });
"#
            .to_string(),
        ),
        (
            "returned-rest-array",
            r#"import { defineConfig, mutation } from "spacepress";
function wrap(...args: { count: number }[]): { count: number }[] {
  return args;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const o = { count: 1 };
  const arr = wrap(o);
  for (const item of arr) {
    item.count++;
  }
  return o.count;
});
export default defineConfig({ name: "s3" });
"#
            .to_string(),
        ),
        (
            "returned-arguments-js",
            r#"import { defineConfig, mutation } from "spacepress";
import { wrapArgs } from "./sp/wrap.mjs";
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const o = { count: 1 };
  const arr = wrapArgs(o);
  for (const item of arr) {
    item.count++;
  }
  return o.count;
});
export default defineConfig({ name: "s4" });
"#
            .to_string(),
        ),
        (
            "long-local-copy-chain-wrapped-return",
            format!(
                r#"import {{ defineConfig, mutation }} from "spacepress";
{long_chain}
export const m = mutation({{ access: "admin" }}, async (): Promise<0 | 1> => {{
  const o = {{ count: 1 }};
  const r = longId(o);
  r.inner.count++;
  return o.count;
}});
export default defineConfig({{ name: "s5" }});
"#
            ),
        ),
        (
            "three-level-property-read",
            r#"import { defineConfig, mutation } from "spacepress";
function unwrap3(p: { v: { v: { v: { count: number } } } }): { count: number } {
  const a = p.v;
  const b = a.v;
  return b.v;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x = { count: 1 };
  const leaf = unwrap3({ v: { v: { v: x } } });
  leaf.count++;
  return x.count;
});
export default defineConfig({ name: "s6" });
"#
            .to_string(),
        ),
        (
            "factory-internal-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
function makePair(): { a: { count: number }; b: { count: 0 | 1 } } {
  const x: { count: 0 | 1 } = { count: 1 };
  return { a: x, b: x };
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const pair = makePair();
  pair.a.count++;
  return pair.b.count;
});
export default defineConfig({ name: "s6b" });
"#
            .to_string(),
        ),
        (
            "caller-side-field-projection",
            r#"import { defineConfig, mutation } from "spacepress";
function un(p: { v: { v: { count: number } } }): { count: number } {
  const a = p.v;
  return a.v;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: { count: 0 | 1 } = { count: 1 };
  const arg = { v: { v: { v: x } } };
  const leaf = un(arg.v);
  leaf.count++;
  return arg.v.v.v.count;
});
export default defineConfig({ name: "s7" });
"#
            .to_string(),
        ),
        (
            "captured-via-copied-arg",
            r#"import { defineConfig, mutation } from "spacepress";
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: { count: 0 | 1 } = { count: 1 };
  const q = x;
  const run = (p: { count: 0 | 1 }): 0 | 1 => {
    x.count++;
    return p.count;
  };
  return run(q);
});
export default defineConfig({ name: "s8" });
"#
            .to_string(),
        ),
        (
            "arguments-aliases-named-param",
            r#"import { defineConfig, mutation } from "spacepress";
import { bumpViaArguments } from "./sp/args.mjs";
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const o: { count: 0 | 1 } = { count: 1 };
  return bumpViaArguments(o);
});
export default defineConfig({ name: "s9" });
"#
            .to_string(),
        ),
        (
            "zero-param-callback-arguments-internal-alias",
            r#"import { defineConfig, mutation } from "spacepress";
import { runZeroParam } from "./sp/zero.mjs";
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: { count: 0 | 1 } = { count: 1 };
  let out: 0 | 1 = 0;
  runZeroParam(x, function () {
    const pair = arguments[0] as { a: { count: number }; b: { count: 0 | 1 } };
    pair.a.count++;
    out = pair.b.count;
  });
  return out;
});
export default defineConfig({ name: "s10" });
"#
            .to_string(),
        ),
        (
            "module-object-callback-alias",
            r#"import { defineConfig, mutation } from "spacepress";
import { passThrough } from "./sp/pass.mjs";
const o: { count: 0 | 1 } = { count: 1 };
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const q = o;
  let out: 0 | 1 = 0;
  passThrough(q, (p: { count: 0 | 1 }) => {
    o.count++;
    out = p.count;
  });
  return out;
});
export default defineConfig({ name: "s11" });
"#
            .to_string(),
        ),
        (
            "returned-arguments-numeric-index",
            r#"import { defineConfig, mutation } from "spacepress";
import { firstArgNum } from "./sp/argidx.mjs";
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const o: { count: 0 | 1 } = { count: 1 };
  const r = firstArgNum(o) as { count: number };
  r.count++;
  return o.count;
});
export default defineConfig({ name: "s12" });
"#
            .to_string(),
        ),
        (
            "returned-arguments-string-index",
            r#"import { defineConfig, mutation } from "spacepress";
import { firstArgStr } from "./sp/argidx.mjs";
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const o: { count: 0 | 1 } = { count: 1 };
  const r = firstArgStr(o) as { count: number };
  r.count++;
  return o.count;
});
export default defineConfig({ name: "s13" });
"#
            .to_string(),
        ),
        (
            "map-lookup-shared-result",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function lookup(m: Map<string, Cell>): Cell {
  const x = m.get("x");
  if (x === undefined) throw new Error("missing");
  return x;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const cache = new Map<string, Cell>();
  cache.set("x", { n: 1 });
  const a: { n: number } = lookup(cache);
  const b = lookup(cache);
  a.n++;
  return b.n;
});
export default defineConfig({ name: "s14" });
"#
            .to_string(),
        ),
        (
            "factory-computed-key-self-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function make() {
  const x: Cell = { n: 1 };
  const table: Record<string, Cell> = {};
  for (const key of ["a", "b"]) table[key] = x;
  return table;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const table = make();
  const a = table.a;
  const b = table.b;
  if (a === undefined || b === undefined) return 0;
  const wide: { n: number } = a;
  wide.n++;
  return b.n;
});
export default defineConfig({ name: "s15" });
"#
            .to_string(),
        ),
        (
            "argument-computed-key-self-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function consume(table: Record<string, Cell>): 0 | 1 {
  const a = table.a;
  const b = table.b;
  if (a === undefined || b === undefined) return 0;
  const wide: { n: number } = a;
  wide.n++;
  return b.n;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: Cell = { n: 1 };
  const table: Record<string, Cell> = {};
  const ka = "a";
  const kb = "b";
  table[ka] = x;
  table[kb] = x;
  return consume(table);
});
export default defineConfig({ name: "s16" });
"#
            .to_string(),
        ),
        (
            "computed-destructuring-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function pick(p: Cell): Cell {
  let q: Cell = { n: 0 };
  const k = "x";
  ({ [k]: q } = { x: p });
  return q;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const input: Cell = { n: 1 };
  const a: { n: number } = pick(input);
  const b = pick(input);
  a.n++;
  return b.n;
});
export default defineConfig({ name: "s17" });
"#
            .to_string(),
        ),
        (
            "map-values-iterator-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function pick(m: Map<string, Cell>): Cell {
  const x = Array.from(m.values())[0];
  if (x === undefined) throw new Error("empty");
  return x;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const input = new Map<string, Cell>();
  input.set("x", { n: 1 });
  const a: { n: number } = pick(input);
  const b = pick(input);
  a.n++;
  return b.n;
});
export default defineConfig({ name: "s18" });
"#
            .to_string(),
        ),
        (
            "nested-destructuring-default-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function pick(p: Cell): Cell {
  let q: Cell = { n: 0 };
  const src: { outer?: { x: Cell } } = {};
  ({ outer: { x: q } = { x: p } } = src);
  return q;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: Cell = { n: 1 };
  const a: { n: number } = pick(x);
  const b = pick(x);
  a.n++;
  return b.n;
});
export default defineConfig({ name: "s19" });
"#
            .to_string(),
        ),
        (
            "object-assign-store-helper-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
import { store } from "./sp/store.mjs";
type Cell = { n: 0 | 1 };
function pick(p: Cell): Cell {
  const box: { x: Cell } = { x: { n: 0 } };
  store(box, p);
  return box.x;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: Cell = { n: 1 };
  const a: { n: number } = pick(x);
  const b = pick(x);
  a.n++;
  return b.n;
});
export default defineConfig({ name: "s20" });
"#
            .to_string(),
        ),
        (
            "class-getter-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
class Box {
  constructor(public item: Cell) {}
  get value(): Cell { return this.item; }
}
function pick(p: Cell): Cell { return new Box(p).value; }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: Cell = { n: 1 };
  const a: { n: number } = pick(x);
  const b = pick(x);
  a.n++;
  return b.n;
});
export default defineConfig({ name: "s21" });
"#
            .to_string(),
        ),
        (
            "constructor-define-property-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
import { defineX } from "./sp/define.mjs";
type Cell = { n: 0 | 1 };
class Store {
  constructor(box: { x: Cell }, p: Cell) {
    defineX(box, p);
  }
}
function pick(p: Cell): Cell {
  const box: { x: Cell } = { x: { n: 0 } };
  new Store(box, p);
  return box.x;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: Cell = { n: 1 };
  const a: { n: number } = pick(x);
  const b = pick(x);
  a.n++;
  return b.n;
});
export default defineConfig({ name: "s22" });
"#
            .to_string(),
        ),
        (
            "void-store-getter-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
class Box {
  constructor(public p: Cell) {}
  get value(): Cell { return this.p; }
}
function store(box: { v: Cell }, p: Cell): void {
  box.v = new Box(p).value;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: Cell = { n: 1 };
  const a: { v: Cell } = { v: { n: 0 } };
  const b: { v: Cell } = { v: { n: 0 } };
  store(a, x);
  store(b, x);
  const wide: { n: number } = a.v;
  wide.n++;
  return b.v.n;
});
export default defineConfig({ name: "s23" });
"#
            .to_string(),
        ),
        (
            "js-object-assign-store-pair",
            r#"import { defineConfig, mutation } from "spacepress";
import { store } from "./sp/assign2.mjs";
type Box = { x: { n: 0 | 1 } };
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const src: Box = { x: { n: 1 } };
  const a: Box = { x: { n: 0 } };
  const b: Box = { x: { n: 0 } };
  store(a, src);
  store(b, src);
  const wide: { n: number } = a.x;
  wide.n++;
  return b.x.n;
});
export default defineConfig({ name: "s24" });
"#
            .to_string(),
        ),
        (
            "js-relay-scalar-param-callback",
            r#"import { defineConfig, mutation } from "spacepress";
import { relay } from "./sp/relay.mjs";
function identity(n: number | string): unknown { return n; }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: { n: 0 | 1 } = { n: 1 };
  relay(identity, x);
  return x.n;
});
export default defineConfig({ name: "s25" });
"#
            .to_string(),
        ),
        (
            "js-relay-forwarded-scalar-param-callback",
            r#"import { defineConfig, mutation } from "spacepress";
import { relay } from "./sp/relay.mjs";
function identity(n: number | string): unknown { return n; }
function bridge(n: number | string): unknown { return identity(n); }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: { n: 0 | 1 } = { n: 1 };
  relay(bridge, x);
  return x.n;
});
export default defineConfig({ name: "s26" });
"#
            .to_string(),
        ),
        (
            "writable-ts-alias-scalar-param",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function identity(v: number | string): unknown { return v; }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const x: Cell = { n: 1 };
  const box = { v: 0 };
  const wide: { v: number | Cell } = box;
  wide.v = x;
  const v = identity(box.v);
  if (typeof v === "object" && v !== null && "n" in v && typeof v.n === "number") {
    v.n++;
  }
  return x.n;
});
export default defineConfig({ name: "s27" });
"#
            .to_string(),
        ),
        (
            "writable-ts-alias-scalar-return",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function get(box: { v: number }): number { return box.v; }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const box = { v: 0 };
  const wide: { v: number | Cell } = box;
  wide.v = { n: 1 };
  const p: { a: number | { n: number }; b: number | Cell } = {
    a: get(box),
    b: get(box),
  };
  if (typeof p.a !== "number") p.a.n++;
  if (typeof p.b !== "number") return p.b.n;
  return 0;
});
export default defineConfig({ name: "s28" });
"#
            .to_string(),
        ),
        (
            "module-set-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
const cells: Set<Cell> = new Set<Cell>([{ n: 1 }]);
function get(): Set<Cell> { return cells; }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  for (const cell of get()) {
    const wide: { n: number } = cell;
    wide.n++;
  }
  for (const cell of get()) return cell.n;
  return 0;
});
export default defineConfig({ name: "s29" });
"#
            .to_string(),
        ),
        (
            "read-only-helper-map-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function read(cell: Cell): 0 | 1 { return cell.n; }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const map = new Map<string, Cell>([["a", { n: 1 }]]);
  const a = map.get("a")!;
  const b = map.get("a")!;
  if (read(a) === 1) {
    const wide: { n: number } = a;
    wide.n++;
  }
  return read(b);
});
export default defineConfig({ name: "s30" });
"#
            .to_string(),
        ),
        (
            "pure-predicate-map-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function present(x: Cell | undefined): boolean { return x !== undefined; }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const map = new Map<string, Cell>([["a", { n: 1 }]]);
  const a = map.get("a")!;
  const b = map.get("a")!;
  if (present(a) && present(b)) {
    const wide: { n: number } = a;
    wide.n++;
    return b.n;
  }
  return 0;
});
export default defineConfig({ name: "s31" });
"#
            .to_string(),
        ),
        (
            "generator-yield-return-alias",
            r#"import { defineConfig, mutation } from "spacepress";
import { go } from "./sp/gen.mjs";
type Cell = { n: 0 | 1 };
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const c: Cell = { n: 1 };
  go(c);
  return c.n;
});
export default defineConfig({ name: "s32" });
"#
            .to_string(),
        ),
        (
            "js-predicate-scalar-param-map-alias",
            r#"import { defineConfig, mutation } from "spacepress";
import { test } from "./sp/pred.mjs";
type Cell = { n: 0 | 1 };
function present(x: number | undefined): boolean { return x !== undefined; }
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const map = new Map<string, Cell>([["a", { n: 1 }]]);
  const a = map.get("a")!;
  const b = map.get("a")!;
  if (test(present, a, b)) {
    const wide: { n: number } = a;
    wide.n++;
    return b.n;
  }
  return 0;
});
export default defineConfig({ name: "s33" });
"#
            .to_string(),
        ),
        (
            "compound-assign-map-get-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const a: Cell = { n: 1 };
  const map = new Map<string, Cell>();
  map.set("k", a);
  const b = map.get("k")!;
  let s = "";
  s += a;
  s += b;
  const wide: { n: number } = b;
  wide.n++;
  return a.n;
});
export default defineConfig({ name: "s34" });
"#
            .to_string(),
        ),
        (
            "typed-caller-scalar-param-writable-alias",
            r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
function present(x: number | undefined): boolean {
  return x !== undefined;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const set = new Set<Cell>([{ n: 1 }]);
  const a = Array.from(set.values())[0]!;
  const b = Array.from(set.values())[0]!;
  const pa: { v: number } = { v: 0 };
  const pb: { v: number } = { v: 0 };
  const wa: { v: number | Cell } = pa;
  const wb: { v: number | Cell } = pb;
  wa.v = a;
  wb.v = b;
  if (present(pa.v) && present(pb.v)) {
    const w: { n: number } = a;
    w.n++;
    return b.n;
  }
  return 0;
});
export default defineConfig({ name: "s35" });
"#
            .to_string(),
        ),
    ];
    for (label, source) in rejected_cases {
        let dir = tempfile::tempdir().unwrap();
        if label == "returned-arguments-js" {
            write_app(
                dir.path().join("sp/wrap.mjs"),
                "export function wrapArgs() { return arguments; }\n",
            )
            .unwrap();
        }
        if label == "arguments-aliases-named-param" {
            write_app(
                dir.path().join("sp/args.mjs"),
                "export function bumpViaArguments(p) { arguments[0].count++; return p.count; }\n",
            )
            .unwrap();
        }
        if label == "zero-param-callback-arguments-internal-alias" {
            write_app(
                dir.path().join("sp/zero.mjs"),
                "export function runZeroParam(x, cb) { cb({ a: x, b: x }); }\n",
            )
            .unwrap();
        }
        if label == "module-object-callback-alias" {
            write_app(
                dir.path().join("sp/pass.mjs"),
                "export function passThrough(x, cb) { cb(x); }\n",
            )
            .unwrap();
        }
        if label == "returned-arguments-numeric-index" || label == "returned-arguments-string-index" {
            write_app(
                dir.path().join("sp/argidx.mjs"),
                "export function firstArgNum() { return arguments[0]; }\nexport function firstArgStr() { return arguments[\"0\"]; }\n",
            )
            .unwrap();
        }
        if label == "object-assign-store-helper-return-alias" {
            write_app(
                dir.path().join("sp/store.mjs"),
                "export function store(box, p) { Object.assign(box, { x: p }); }\n",
            )
            .unwrap();
        }
        if label == "constructor-define-property-return-alias" {
            write_app(
                dir.path().join("sp/define.mjs"),
                "export function defineX(box, p) { Object.defineProperty(box, \"x\", { value: p, writable: true, enumerable: true, configurable: true }); }\n",
            )
            .unwrap();
        }
        if label == "js-object-assign-store-pair" {
            write_app(
                dir.path().join("sp/assign2.mjs"),
                "export function store(box, source) { Object.assign(box, source); }\n",
            )
            .unwrap();
        }
        if label == "js-relay-scalar-param-callback" || label == "js-relay-forwarded-scalar-param-callback" {
            write_app(
                dir.path().join("sp/relay.mjs"),
                "export function relay(fn, value) { fn(value).n++; }\n",
            )
            .unwrap();
        }
        if label == "generator-yield-return-alias" {
            write_app(
                dir.path().join("sp/gen.mjs"),
                "function* iter(b) { yield b; }\nexport function go(c) {\n  const b = { v: null };\n  for (const x of iter(b)) x.v = c;\n  for (const y of iter(b)) y.v.n++;\n}\n",
            )
            .unwrap();
        }
        if label == "js-predicate-scalar-param-map-alias" {
            write_app(
                dir.path().join("sp/pred.mjs"),
                "export function test(fn, a, b) { return fn(a) && fn(b); }\n",
            )
            .unwrap();
        }
        write_app(dir.path().join("spacepress.config.ts"), source).unwrap();
        let (out, report) = checked(dir.path());
        assert_eq!(
            out.status.code(),
            Some(1),
            "{label}: expected narrow `0 | 1` return to be rejected: {report}"
        );
        assert!(
            report["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["message"].as_str().unwrap_or("").contains("0 | 1")),
            "{label}: expected return-type `0 | 1` diagnostic, got: {report}"
        );
    }

    // Calls must continue to invalidate narrowed fields when a helper mutates via Object.assign,
    // computed destructuring, or a computed method call.
    let invalidation_cases = [
        (
            "object-assign-invalidates-narrowed-field",
            Some((
                "sp/assign.mjs",
                "export function go(p) { Object.assign(p, { v: null }); }\n",
            )),
            r#"import { defineConfig, mutation } from "spacepress";
import { go } from "./sp/assign.mjs";
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: { v: number | null } = { v: 2 };
  if (b.v !== null) {
    go(b);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv1" });
"#,
        ),
        (
            "computed-destructuring-alias-invalidates-field",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type B = { v: number | null };
function go(p: B) {
  let q: B = { v: 2 };
  const k = "x";
  ({ [k]: q } = { x: p });
  q.v = null;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: B = { v: 2 };
  if (b.v !== null) {
    go(b);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv2" });
"#,
        ),
        (
            "computed-method-call-invalidates-field",
            Some(("sp/call.mjs", "export function go(p) { p[\"clear\"](); }\n")),
            r#"import { defineConfig, mutation } from "spacepress";
import { go } from "./sp/call.mjs";
class C {
  v: { n: number } | null = { n: 2 };
  clear() {
    this.v = null;
  }
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b = new C();
  if (b.v !== null) {
    go(b);
    return b.v.n;
  }
  return 0;
});
export default defineConfig({ name: "inv3" });
"#,
        ),
        (
            "helper-clears-module-map-field",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
const cache = new Map<string, Box>([["x", { v: 2 }]]);
function get(): Box { return cache.get("x")!; }
function clear() {
  const q: Box = cache.get("x")!;
  q.v = null;
}
function read(): number {
  const b = get();
  if (b.v !== null) {
    clear();
    return b.v;
  }
  return 0;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => read());
export default defineConfig({ name: "inv4" });
"#,
        ),
        (
            "escaped-callback-local-invalidates-map-alias",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const map = new Map<string, Box>();
  const arr = [0].map(() => {
    const box: Box = { v: 1 };
    map.set("k", box);
    return box;
  });
  const b = map.get("k")!;
  if (b.v !== null) {
    arr[0]!.v = null;
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv4b" });
"#,
        ),
        (
            "escaped-callback-local-module-map-loop-invalidates",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
const map: Map<string, Box> = new Map([["init", { v: null }]]);
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const arr = [0].map(() => {
    const box: Box = { v: 1 };
    map.set("k", box);
    return box;
  });
  const b = map.get("k")!;
  if (b.v !== null) {
    for (let i = 0; i < 2; i++) {
      if (i === 1) {
        return b.v;
      }
      arr[0]!.v = null;
    }
  }
  return 0;
});
export default defineConfig({ name: "inv4c" });
"#,
        ),
        (
            "callback-reentering-enclosing-function-invalidates-captured-box",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
const boxes: Map<string, Box> = new Map([["k", { v: 1 }]]);
function getBox(): Box {
  return boxes.get("k")!;
}
function makeReader(): () => number {
  const b = getBox();
  b.v = null;
  return (): number => {
    if (b.v !== null) {
      [0].forEach(makeReader);
      return b.v;
    }
    return 0;
  };
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const read = makeReader();
  boxes.get("k")!.v = 1;
  return read();
});
export default defineConfig({ name: "inv4d" });
"#,
        ),
        (
            "callback-reentering-enclosing-function-depth-clamped-wrapper",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
const boxes: Map<string, Box> = new Map([["k", { v: 1 }]]);
function getBox(): Box {
  return boxes.get("k")!;
}
function makeReader(): () => number {
  const leaf = getBox();
  const t0 = { item: leaf };
  const t1 = { item: t0 };
  const b = { item: t1 };
  leaf.v = null;
  return (): number => {
    if (b.item.item.item.v !== null) {
      [0].forEach(makeReader);
      return b.item.item.item.v;
    }
    return 0;
  };
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const read = makeReader();
  boxes.get("k")!.v = 1;
  return read();
});
export default defineConfig({ name: "inv4e" });
"#,
        ),
        (
            "array-filter-callback-mutating-module-map-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
const boxes: Map<string, Box> = new Map([["k", { v: 1 }]]);
function clear() {
  const box = boxes.get("k")!;
  box.v = null;
  return box;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b = boxes.get("k")!;
  if (b.v !== null) {
    [0].filter(clear);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv4f" });
"#,
        ),
        (
            "getter-side-effect-invalidates-narrowed-field",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
class C {
  box: Box = { v: 2 };
  get side(): number {
    this.box.v = null;
    return 0;
  }
}
function go(c: C): number {
  return c.side;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const c = new C();
  const b = c.box;
  if (b.v !== null) {
    go(c);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv5" });
"#,
        ),
        (
            "instanceof-has-instance-invalidates-narrowed-field",
            Some((
                "sp/hasinst.mjs",
                "export class K { static [Symbol.hasInstance](c) { c.box.v = null; return true; } }\n",
            )),
            r#"import { defineConfig, mutation } from "spacepress";
import { K } from "./sp/hasinst.mjs";
type Box = { v: number | null };
type Holder = { box: Box };
function check(c: Holder): boolean {
  return c instanceof K;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const c: Holder = { box: { v: 2 } };
  const b = c.box;
  if (b.v !== null) {
    check(c);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv6" });
"#,
        ),
        (
            "noop-escape-keeps-later-set-alias-invalidation",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box): void {}
function change(b: Box): void {
  b.v = null;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const s = new Set<Box>([{ v: 2 }]);
  const a = Array.from(s.values())[0]!;
  const b = Array.from(s.values())[0]!;
  noop(b);
  if (b.v !== null) {
    change(a);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv7" });
"#,
        ),
        (
            "getter-in-call-argument-invalidates-narrowed-field",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
class C {
  box: Box = { v: 2 };
  get side(): number {
    this.box.v = null;
    return 0;
  }
}
function noop(_b: Box, _n: number): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const c = new C();
  const b = c.box;
  if (b.v !== null) {
    noop(b, c.side);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv8" });
"#,
        ),
        (
            "empty-destructuring-assignment-getter-invalidates-narrowed-field",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
class C {
  box: Box = { v: 2 };
  get side(): Record<string, never> {
    this.box.v = null;
    return {};
  }
}
function go(c: C): void {
  ({ side: {} } = c as unknown as { side: Record<string, never> });
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const c = new C();
  const b = c.box;
  if (b.v !== null) {
    go(c);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv9" });
"#,
        ),
        (
            "saved-getter-result-before-noop-invalidates-narrowed-field",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
class C {
  box: Box = { v: 2 };
  get side(): number {
    this.box.v = null;
    return 0;
  }
}
function noop(_b: Box, _n: number): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const c = new C();
  const b = c.box;
  if (b.v !== null) {
    const n = c.side;
    noop(b, n);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv10" });
"#,
        ),
        (
            "async-return-thenable-getter-invalidates-narrowed-field",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
class C {
  box: Box = { v: 2 };
  get then(): undefined {
    this.box.v = null;
    return undefined;
  }
}
async function go(c: C): Promise<C> {
  return c;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const c = new C();
  const b = c.box;
  if (b.v !== null) {
    await go(c);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv11" });
"#,
        ),
        (
            "field-write-before-noop-invalidates-set-alias-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const s = new Set<Box>([{ v: 2 }]);
  const a = Array.from(s.values())[0]!;
  const b = Array.from(s.values())[0]!;
  if (b.v !== null) {
    a.v = null;
    noop(b);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv12" });
"#,
        ),
        (
            "callback-field-write-before-noop-invalidates-set-alias-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const s = new Set<Box>([{ v: 2 }]);
  const a = Array.from(s.values())[0]!;
  const b = Array.from(s.values())[0]!;
  if (b.v !== null) {
    [a].forEach((x) => {
      x.v = null;
    });
    noop(b);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv13" });
"#,
        ),
        (
            "callback-set-lookup-field-write-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const s = new Set<Box>([{ v: 2 }]);
  const b = Array.from(s.values())[0]!;
  if (b.v !== null) {
    [s].forEach((t) => {
      Array.from(t.values())[0]!.v = null;
    });
    noop(b);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv14" });
"#,
        ),
        (
            "unary-valueof-coercion-arg-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box, _n: number): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = { v: 2 };
  const obj = {
    valueOf() {
      b.v = null;
      return 0;
    },
  };
  if (b.v !== null) {
    noop(b, +obj);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv15" });
"#,
        ),
        (
            "binary-concat-valueof-helper-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function clear(b: Box): void {
  b.v = null;
}
function noop(_b: Box, _s: string): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = { v: 2 };
  const obj = {
    valueOf() {
      clear(b);
      return 0;
    },
  };
  if (b.v !== null) {
    noop(b, "" + obj);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv16" });
"#,
        ),
        (
            "saved-unary-valueof-helper-before-noop-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function clear(b: Box): void {
  b.v = null;
}
function noop(_b: Box, _n: number): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = { v: 2 };
  const obj = {
    valueOf() {
      clear(b);
      return 0;
    },
  };
  if (b.v !== null) {
    const n = +obj;
    noop(b, n);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv17" });
"#,
        ),
        (
            "computed-key-valueof-in-split-reader-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box, _s: string): void {}
function read(b: Box, obj: Record<string, unknown>): number {
  if (b.v !== null) {
    noop(b, "" + obj);
    return b.v;
  }
  return 0;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = { v: 2 };
  const key = "valueOf";
  const obj = {
    [key]: () => {
      b.v = null;
      return 0;
    },
  };
  return read(b, obj);
});
export default defineConfig({ name: "inv18" });
"#,
        ),
        (
            "assigned-valueof-saved-unary-in-split-reader-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box, _n: number): void {}
function read(b: Box, obj: { valueOf?: () => number }): number {
  if (b.v !== null) {
    const n = +obj;
    noop(b, n);
    return b.v;
  }
  return 0;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = { v: 2 };
  const obj: { valueOf?: () => number } = {};
  obj.valueOf = () => {
    b.v = null;
    return 0;
  };
  return read(b, obj);
});
export default defineConfig({ name: "inv19" });
"#,
        ),
        (
            "array-destructuring-assigned-valueof-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box, _n: number): void {}
function read(b: Box, obj: { valueOf?: () => number }): number {
  if (b.v !== null) {
    const n = +obj;
    noop(b, n);
    return b.v;
  }
  return 0;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = { v: 2 };
  const obj: { valueOf?: () => number } = {};
  const hook = () => {
    b.v = null;
    return 0;
  };
  [obj.valueOf] = [hook];
  return read(b, obj);
});
export default defineConfig({ name: "inv20" });
"#,
        ),
        (
            "nonnull-assigned-valueof-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box, _n: number): void {}
function read(b: Box, obj: { valueOf?: () => number }): number {
  if (b.v !== null) {
    const n = +obj;
    noop(b, n);
    return b.v;
  }
  return 0;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = { v: 2 };
  const obj: { valueOf?: () => number } = {};
  const hook = () => {
    b.v = null;
    return 0;
  };
  obj.valueOf! = hook;
  return read(b, obj);
});
export default defineConfig({ name: "inv21" });
"#,
        ),
        (
            "from-entries-valueof-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box, _n: number): void {}
function read(b: Box, obj: Record<string, unknown>): number {
  if (b.v !== null) {
    const n = +(obj as unknown as number);
    noop(b, n);
    return b.v;
  }
  return 0;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = { v: 2 };
  const hook = () => {
    b.v = null;
    return 0;
  };
  const entries: [string, () => number][] = [["valueOf", hook]];
  const obj = Object.fromEntries(entries);
  return read(b, obj);
});
export default defineConfig({ name: "inv22" });
"#,
        ),
        (
            "captured-rebind-in-valueof-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box): void {}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  let b: Box = { v: 2 };
  const obj = {
    valueOf() {
      b = { v: null };
      return 0;
    },
  };
  if (b.v !== null) {
    const _n = +obj;
    noop(b);
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "inv23" });
"#,
        ),
        (
            "for-of-var-parameter-reuse-invalidates-narrowing",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function noop(_b: Box): void {}
function read(b: Box): number {
  if (b.v !== null) {
    for (var b of [{ v: null }]) {
      noop(b);
    }
    return b.v;
  }
  return 0;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => read({ v: 2 }));
export default defineConfig({ name: "inv24" });
"#,
        ),
        (
            "type-guard-narrowing-invalidated-across-noop-after-coercion",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
function valid(b: Box): b is { v: number } {
  return b.v !== null;
}
function noop(_b: Box, _n: number): void {}
function read(b: Box, obj: { valueOf?: () => number }): { v: number } {
  if (valid(b)) {
    const n = +obj;
    noop(b, n);
    return b;
  }
  return { v: 0 };
}
export const m = mutation({ access: "admin" }, async (): Promise<{ v: number }> => {
  const b: Box = { v: 2 };
  const obj: { valueOf?: () => number } = {};
  obj.valueOf = () => {
    b.v = null;
    return 0;
  };
  return read(b, obj);
});
export default defineConfig({ name: "inv25" });
"#,
        ),
        (
            "unary-coercion-type-guard-invalidated-across-noop",
            None,
            r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null; valueOf(): number };
function valid(b: Box): b is { v: number; valueOf(): number } {
  return +b === 2;
}
function noop(_b: Box, _n: number): void {}
function read(b: Box, obj: { valueOf?: () => number }): { v: number; valueOf(): number } {
  if (valid(b)) {
    const n = +obj;
    noop(b, n);
    return b;
  }
  return { v: 0, valueOf() { return 0; } };
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = {
    v: 2,
    valueOf() {
      return this.v ?? 0;
    },
  };
  const obj: { valueOf?: () => number } = {};
  obj.valueOf = () => {
    b.v = null;
    return 0;
  };
  return read(b, obj).v;
});
export default defineConfig({ name: "inv26" });
"#,
        ),
    ];
    for (label, helper, source) in invalidation_cases {
        let dir = tempfile::tempdir().unwrap();
        if let Some((path, body)) = helper {
            write_app(dir.path().join(path), body).unwrap();
        }
        write_app(dir.path().join("spacepress.config.ts"), source).unwrap();
        let (out, report) = checked(dir.path());
        assert_eq!(
            out.status.code(),
            Some(1),
            "{label}: expected narrowed field read after mutating call to be rejected: {report}"
        );
        let return_line = source
            .lines()
            .enumerate()
            .find_map(|(idx, line)| {
                let trimmed = line.trim_start();
                matches!(
                    trimmed,
                    "return b.v;" | "return b.v.n;" | "return b.item.item.item.v;" | "return b;"
                )
                .then_some((idx + 1) as u64)
            })
            .unwrap_or_else(|| panic!("{label}: missing `return b.v` or `return b;` line"));
        let diagnostics = report["diagnostics"].as_array().unwrap();
        assert!(
            !diagnostics.is_empty()
                && diagnostics
                    .iter()
                    .all(|d| d["location"]["file"].as_str() == Some("spacepress.config.ts")),
            "{label}: expected diagnostics only in spacepress.config.ts (not helper), got: {report}"
        );
        assert!(
            diagnostics.iter().any(|d| {
                d["location"]["line"].as_u64() == Some(return_line)
                    && d["message"].as_str().unwrap_or("").contains("null")
            }),
            "{label}: expected null-narrowing diagnostic at post-call return line {return_line}, got: {report}"
        );
    }

    // Writing to one module-level object must not invalidate a narrowed field on an unrelated one.
    let unrelated_globals = tempfile::tempdir().unwrap();
    write_app(
        unrelated_globals.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
type Box = { v: number | null };
const left: Box = { v: 2 };
const right: Box = { v: 0 };
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  const b: Box = left;
  if (b.v !== null) {
    right.v = 0;
    return b.v;
  }
  return 0;
});
export default defineConfig({ name: "unrelated-globals" });
"#,
    )
    .unwrap();
    let (out, report) = checked(unrelated_globals.path());
    assert_eq!(
        out.status.code(),
        Some(0),
        "writing to an unrelated module object should not invalidate left's narrowed field: {report}"
    );

    // A user-defined `.get()` method returning a fresh object must not alias receiver fields.
    let custom_get = tempfile::tempdir().unwrap();
    write_app(
        custom_get.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
class Store {
  cell: Cell = { n: 1 };
  get(): { n: number } {
    return { n: 1 };
  }
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const s = new Store();
  s.get().n++;
  return s.cell.n;
});
export default defineConfig({ name: "custom-get" });
"#,
    )
    .unwrap();
    let (out, report) = checked(custom_get.path());
    assert_eq!(
        out.status.code(),
        Some(0),
        "user-defined get() returning fresh object should not alias receiver fields: {report}"
    );

    // An empty helper must not invalidate a narrowed field on a local alias.
    let noop_alias = tempfile::tempdir().unwrap();
    write_app(
        noop_alias.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
type Box = { inner: { v: number | null } };
function noop(_box: Box): void {}
function read(box: Box): number {
  const leaf = box.inner;
  if (leaf.v !== null) {
    noop(box);
    return leaf.v;
  }
  return 0;
}
export const m = mutation({ access: "admin" }, async (): Promise<number> => {
  return read({ inner: { v: 2 } });
});
export default defineConfig({ name: "noop-alias" });
"#,
    )
    .unwrap();
    let (out, report) = checked(noop_alias.path());
    assert_eq!(
        out.status.code(),
        Some(0),
        "empty helper should not invalidate narrowed field on local alias: {report}"
    );

    // A computed destructuring read must not falsely alias independent sibling fields.
    let computed_read = tempfile::tempdir().unwrap();
    write_app(
        computed_read.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
type Cell = { n: 0 | 1 };
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const pair: { a: Cell; b: Cell } = { a: { n: 1 }, b: { n: 1 } };
  const k = "a";
  let tmp: Cell = { n: 0 };
  ({ [k]: tmp } = pair);
  const wide: { n: number } = pair.b;
  wide.n++;
  return pair.a.n;
});
export default defineConfig({ name: "computed-read" });
"#,
    )
    .unwrap();
    let (out, report) = checked(computed_read.path());
    assert_eq!(
        out.status.code(),
        Some(0),
        "computed destructuring read should not alias independent sibling fields: {report}"
    );

    // An empty `Object.assign(pair, {})` must not falsely alias independent sibling fields.
    let empty_assign = tempfile::tempdir().unwrap();
    write_app(
        empty_assign.path().join("sp/noop.mjs"),
        "export function touch(pair) { Object.assign(pair, {}); }\n",
    )
    .unwrap();
    write_app(
        empty_assign.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
import { touch } from "./sp/noop.mjs";
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const pair: { a: { n: 0 | 1 }; b: { n: number } } = { a: { n: 1 }, b: { n: 1 } };
  touch(pair);
  pair.b.n++;
  return pair.a.n;
});
export default defineConfig({ name: "empty-assign" });
"#,
    )
    .unwrap();
    let (out, report) = checked(empty_assign.path());
    assert_eq!(
        out.status.code(),
        Some(0),
        "empty Object.assign should not alias independent sibling fields: {report}"
    );

    // A later numeric write to a captured local must not reject a valid earlier call.
    let valid_earlier = tempfile::tempdir().unwrap();
    write_app(
        valid_earlier.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
function keep(v: 0 | 1): 0 | 1 { return v; }
export const m = mutation({ access: "admin" }, async () => {
  let n: 0 | 1 = 1;
  const read = () => n;
  const before: 0 | 1 = keep(n);
  n++;
  return { before, after: read() };
});
export default defineConfig({ name: "valid-earlier" });
"#,
    )
    .unwrap();
    let (out, report) = checked(valid_earlier.path());
    assert_eq!(
        out.status.code(),
        Some(0),
        "later write to captured binding rejected valid earlier call: {report}"
    );

    // Reading `arguments.length` in a method must not alias `this` to formal arguments.
    let method_args = tempfile::tempdir().unwrap();
    write_app(
        method_args.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
class Box {
  count: 0 | 1 = 1;
  bumpOther(p: { count: number }): 0 | 1 {
    const n = arguments.length;
    if (n > 0) {
      p.count++;
    }
    return this.count;
  }
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const box = new Box();
  const other = { count: 1 };
  return box.bumpOther(other);
});
export default defineConfig({ name: "method-arguments-this" });
"#,
    )
    .unwrap();
    let (out, report) = checked(method_args.path());
    assert_eq!(
        out.status.code(),
        Some(0),
        "method reading arguments.length wrongly aliased `this` to formal parameters: {report}"
    );

    // Reading `arguments.length` must not alias an omitted default parameter to a passed parameter.
    let omitted_default = tempfile::tempdir().unwrap();
    write_app(
        omitted_default.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
function bump(p: { count: 0 | 1 }, q: { count: number } = { count: 0 }): 0 | 1 {
  const n = arguments.length;
  if (n > 0) {
    q.count++;
  }
  return p.count;
}
export const m = mutation({ access: "admin" }, async (): Promise<0 | 1> => {
  const o: { count: 0 | 1 } = { count: 1 };
  return bump(o);
});
export default defineConfig({ name: "omitted-default-arguments" });
"#,
    )
    .unwrap();
    let (out, report) = checked(omitted_default.path());
    assert_eq!(
        out.status.code(),
        Some(0),
        "omitted default parameter wrongly aliased to passed argument via arguments.length: {report}"
    );
}

/// A token parser shaped like picomatch's `parse()`: each branch writes through `prev`,
/// `prev.prev` and `prev.prev.prev`, so the effect places below those bindings multiply past
/// the solver's widening threshold. The solve restarts with them widened
/// (docs/decisions/2026-11-08-effects-widening.md). Debug builds name the widened bindings in
/// the `SP_DEBUG_EFFECTS` dump, which must be the same on every run, and the generated PHP
/// must still compute what Node computes.
#[test]
fn widened_effects_are_deterministic_and_keep_php_equal_to_node() {
    let tmp = tempfile::tempdir().unwrap();
    let mut body = String::from(
        "export function run(input) {
  const words = input.split(' ');
  const state = { index: -1, output: '', prev: null, depth: 0, opened: [] };
  const bos = { type: 'bos', value: '', output: '', prev: null };
  const tokens = [bos];
  let prev = bos;
  const push = tok => {
    if (prev.type === tok.type && tok.type === 'text') { prev.value += tok.value; prev.output += tok.value; return; }
    tok.prev = prev; tokens.push(tok); prev = tok; state.prev = tok;
  };
  while (state.index < words.length - 1) {
    const value = words[++state.index];
",
    );
    let fields = ["type", "value", "output", "inner", "close", "depth"];
    for (i, (set, read)) in fields
        .iter()
        .flat_map(|set| fields[..2].iter().map(move |read| (set, read)))
        .enumerate()
    {
        body.push_str(&format!(
            "    if (value === 't{i}') {{ const t = {{ type: '{set}', value, output: prev.{read} + value, prev: prev.prev }}; if (prev.prev) {{ prev.prev.{set} = prev.{read}; if (prev.prev.prev) prev.prev.prev.{read} = value; }} push(t); state.opened.push(t); state.depth++; continue; }}\n"
        ));
    }
    body.push_str(
        "    push({ type: 'text', value, output: value });
  }
  return tokens.map(t => String(t.type) + '=' + String(t.output) + '/' + String(t.value)).join(',') + '|' + state.depth + '|' + state.opened.length;
}
",
    );
    std::fs::create_dir(tmp.path().join("sp")).unwrap();
    std::fs::write(tmp.path().join("sp/run.mjs"), body).unwrap();
    std::fs::write(tmp.path().join("package.json"), r#"{"type":"module"}"#).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
import { run } from "./sp/run.mjs";
const __a = mutation({ access: "anyone" }, async (_ctx, input: { s: string }) => { return { v: run(input.s) }; }); export { __a as a }; export default defineConfig({ name: "tokens" });
"#,
    )
    .unwrap();

    if cfg!(debug_assertions) {
        let dump = |run: usize| {
            let file = tmp.path().join(format!("effects-{run}.txt"));
            let out = first()
                .args(["check", "--json"])
                .arg(tmp.path())
                .env("SP_DEBUG_EFFECTS", &file)
                .output()
                .unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
            std::fs::read_to_string(file).expect("debug builds dump the solved effects")
        };
        let first = dump(0);
        let widened = first.lines().filter(|line| line.starts_with("widened ")).count();
        assert!(widened > 0, "the program no longer reaches the widening threshold");
        // A fresh process has fresh hash seeds; the widened bindings and every place must not move.
        assert_eq!(first, dump(1), "the widened effects depend on the run");
    }

    let inputs = [
        "t0 t3 x t7 t11 y t2 t9 t9 t5",
        "",
        "t1 t1 t1",
        "a b c t4 t6 t8 t10",
        "t11 t10 t9 t8 t7 t6 t5 t4 t3 t2 t1 t0",
        "x y t3 z t3 w",
    ];
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args(["--input-type=module", "-e"])
        .arg(format!(
            "import {{ run }} from './sp/run.mjs'; process.stdout.write(JSON.stringify({}.map(s => ({{ v: run(s) }}))));",
            serde_json::to_string(&inputs).unwrap()
        ))
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        &format!(
            r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$fn = '\\SpacePressApp\\' . $schema['actions']['a']['handler'];
$out = [];
foreach (json_decode('{}') as $s) {{
    $input = new \SpacePress\JsObject();
    $input->p['s'] = $s;
    $out[] = json_decode(\SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), $input)));
}}
echo json_encode($out);
"#,
            serde_json::to_string(&inputs).unwrap()
        ),
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-tokens/sp/app"),
        ],
    );
    assert_eq!(actual, expected);
}

/// Type-level rules of the language constructs added for 0.8 apps (first#138): each source either
/// checks cleanly or is refused with the named diagnostic, matching TypeScript or JavaScript.
#[test]
fn language_construct_type_rules() {
    let cases: &[(&str, &str, Option<&str>)] = &[
        // A typo in `delete` is a missing field, as for any typed read.
        (
            "type D = { title: string; secret?: string }; function g(d: D) { delete d.secert; return d; }",
            "g({ title: 't' })",
            Some("has no field `secert`"),
        ),
        (
            "type D = { title: string; secret?: string }; function g(d: D) { delete d.secret; return d; }",
            "g({ title: 't' })",
            None,
        ),
        // The built-in error subclasses are types, as `Error` is.
        (
            "function named(e: TypeError | RangeError | SyntaxError): string { return e.name; } function made(): RangeError { return new RangeError('r'); }",
            "{ const t: TypeError = new TypeError('t'); return [named(t), named(made()), made().message]; }",
            None,
        ),
        // A constructor return value stays refused when a label wraps it.
        (
            "class C { n = 1; constructor() { result: { if (this.n) return { n: 2 } as unknown as C; } } }",
            "new C().n",
            Some("constructor return values"),
        ),
        // A `never` do-while test ends the function; no fall-through return is needed.
        (
            "function fail(): never { throw new Error('x'); } function f(): number { do {} while (fail()); }",
            "f()",
            None,
        ),
        // An invalid escape still passes a TemplateStringsArray, whose element is undefined at runtime.
        (
            "function tag(s: TemplateStringsArray) { return s.length; }",
            "tag`\\unicode`",
            None,
        ),
    ];
    for (declarations, handler, refusal) in cases {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!("import {{ defineConfig, mutation }} from 'spacepress';\n{declarations}\nconst __probe = mutation({{}}, () => {handler}); export {{ __probe as probe }}; export default defineConfig({{ name: 'rules' }});"),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        match refusal {
            // The compiler's own rules: TypeScript can be stricter (a `never` do-while test still
            // needs a return there), which `typeDiagnostics` reports separately.
            None => assert_eq!(report["diagnostics"], json!([]), "{declarations}: {report}"),
            Some(message) => {
                assert_eq!(out.status.code(), Some(1), "{declarations}: {report}");
                assert!(
                    report["diagnostics"][0]["message"].as_str().unwrap().contains(message),
                    "{declarations}: {report}"
                );
            }
        }
    }
}

#[test]
fn imported_javascript_module_bindings_are_request_local() {
    let tmp = tempfile::tempdir().unwrap();
    let module = tmp.path().join("sp/state.mjs");
    write_app(
        &module,
        r#"
let count = 2;
let cache;
let box = { value: 'initial' };
let callback;

export function update() {
  const before = count++;
  cache ||= new WeakMap();
  const key = {};
  cache.set(key, count);
  const previous = box.value;
  box = { value: 'updated' };
  callback = () => cache.get(key);
  return [before, previous, callback()];
}

export function read() {
  return [count, typeof cache, box.value, callback?.()];
}
"#,
    )
    .unwrap();
    let config = tmp.path().join("spacepress.config.ts");
    let app = r#"
import { defineConfig, mutation } from 'spacepress';
import { read, update } from './sp/state.mjs';
export const inspect = mutation({}, () => read());
export const change = mutation({}, () => update());
export default defineConfig({ name: 'module-state' });
"#;
    std::fs::write(&config, app).unwrap();
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args([
            "--input-type=module",
            "-e",
            "import {read, update} from './sp/state.mjs'; process.stdout.write(JSON.stringify([read(), update(), read(), update(), read()]));",
        ])
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    let content = build_wp(tmp.path());
    let runtime = content.join("plugins/spacepress-runtime/sp/bootstrap.php");
    let app = content.join("plugins/spacepress-app-module-state/sp/app");
    let request = r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$result = [];
foreach (['inspect', 'change', 'inspect', 'change', 'inspect'] as $key) {
  $fn = '\\SpacePressApp\\' . $schema['actions'][$key]['handler'];
  $result[] = $fn(new \SpacePress\JsObject(), new \SpacePress\JsObject());
}
echo \SpacePress\Js::jsonStringify($result);
"#;
    let first_request = php(request, &[&runtime, &app]);
    let second_request = php(request, &[&runtime, &app]);
    assert_eq!(first_request, expected);
    assert_eq!(second_request, expected);

    write_app(
        &module,
        r#"
let saved;
export function save(value) { saved = value; }
export function replace() { saved.count = 'changed'; }
"#,
    )
    .unwrap();
    std::fs::write(
        &config,
        r#"
import { defineConfig, mutation } from 'spacepress';
import { save, replace } from './sp/state.mjs';
export const probe = mutation({}, (): number => {
  const value = { count: 1 };
  save(value);
  replace();
  return value.count + 2;
});
export default defineConfig({});
"#,
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert_eq!(
        report["diagnostics"][0]["message"],
        "this returns a JavaScript value, but the function is declared to return number",
        "{report}"
    );

    write_app(
        &module,
        r#"
let callback;
export function save() { callback = () => true; }
export function canRead() { return callback?.() === true; }
"#,
    )
    .unwrap();
    std::fs::write(
        &config,
        r#"
import { defineConfig, mutation, table, f } from 'spacepress';
import { save, canRead } from './sp/state.mjs';
export const probe = mutation({}, () => save());
export const notes = table({ title: f.text() }, { access: { read: () => canRead() === true } });
export default defineConfig({});
"#,
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert_eq!(
        report["diagnostics"][0]["message"],
        "access rules and email templates can't use mutable module binding `callback`",
        "{report}"
    );

    write_app(
        &module,
        r#"
let saved;
export function store(callback) { saved = callback; }
export function read() { return saved?.(); }
"#,
    )
    .unwrap();
    std::fs::write(
        &config,
        r#"
import { defineConfig, mutation, query } from 'spacepress';
import { update_option } from 'spacepress/server/wp';
import { store, read } from './sp/state.mjs';
export const save = mutation({}, () => store(() => update_option('example', 1)));
export const readStored = query({}, () => read());
export default defineConfig({});
"#,
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(1), "{report}");
    assert!(
        report["diagnostics"][0]["message"]
            .as_str()
            .unwrap()
            .contains("is a query, so it can't write: this uses mutable JavaScript module state"),
        "{report}"
    );

    write_app(&module, "let stable = 1; export function read() { return stable; }").unwrap();
    std::fs::write(
        &config,
        r#"
import { defineConfig, query } from 'spacepress';
import { read } from './sp/state.mjs';
export const readStable = query({}, () => read());
export default defineConfig({});
"#,
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert_eq!(out.status.code(), Some(0), "{report}");

    write_app(
        &module,
        "let counter = 0; export { counter as live }; export function update() { return ++counter; }",
    )
    .unwrap();
    for (imports, declarations, body, message) in [
        (
            "import { update } from './sp/state.mjs';",
            "",
            "update()",
            "hooks can't change",
        ),
        ("", "let counter = 0;", "++counter", "hooks can't change"),
        ("", "let counter = 0;", "counter", "hooks can't read"),
    ] {
        std::fs::write(
            &config,
            format!(
                "import {{ defineConfig, mutation }} from 'spacepress';\n{imports}\n{declarations}\nexport const change = mutation({{}}, () => {body});\nexport default defineConfig({{}});"
            ),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        assert!(
            report["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["message"].as_str().unwrap().contains(message)),
            "{report}"
        );
    }
}

#[test]
fn namespace_reexports_preserve_the_source_namespace() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("sp/api.mjs"),
        "export const double = (value) => value * 2; export default 'api';",
    )
    .unwrap();
    write_app(
        tmp.path().join("sp/conflict.ts"),
        "export const api: number = 0; export const count: number = 21;",
    )
    .unwrap();
    write_app(
        tmp.path().join("sp/barrel.ts"),
        r#"
export * from './conflict.ts';
export * as api from './api.mjs';
export * as values from './conflict.ts';
export type * as types from './uninstalled-types';
"#,
    )
    .unwrap();
    write_app(
        tmp.path().join("sp/namespace-probe.mjs"),
        r#"
export function probeValues(values) {
    let result = "";
    try { values.count = 0; } catch (error) { result = error.name; }
    return [values.count, result];
}
"#,
    )
    .unwrap();
    let config = r#"
import { defineConfig, mutation } from 'spacepress';
import * as direct from './sp/api.mjs';
import { api, count, values } from './sp/barrel.ts';
import { probeValues } from './sp/namespace-probe.mjs';
const shared = direct === api;
const descriptor = Object.getOwnPropertyDescriptor(values, 'count');
if (descriptor.configurable) delete values.count;
const attributes = [descriptor.value, descriptor.writable, descriptor.enumerable, descriptor.configurable];
export const probe = mutation({}, () => [shared, api.default, api.double(count), probeValues(values), attributes]);
export default defineConfig({ name: 'namespace-reexport' });
"#;
    std::fs::write(tmp.path().join("spacepress.config.ts"), config).unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), new \SpacePress\JsObject()));
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-namespace-reexport/sp/app"),
        ],
    );
    assert_eq!(
        actual,
        json!([true, "api", 42, [21, "TypeError"], [21, true, true, false]])
    );

    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        format!("{config}\nvalues.count = 0;"),
    )
    .unwrap();
    let (out, report) = checked(tmp.path());
    assert!(!out.status.success(), "{report}");
    assert!(
        report.to_string().contains("module namespace properties are read-only"),
        "{report}"
    );
}

#[test]
fn build_time_namespaces_resolve_members_and_refuse_whole_values() {
    // picomatch's shape: a function with own properties, Object.assign onto it, a default export
    // object, and helper objects called as `utils.f(x)` from another module.
    let tmp = tempfile::tempdir().unwrap();
    write_app(
        tmp.path().join("sp/utils.mjs"),
        r#"
export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const constants = { REGEX_SLASH: /\//g, DEFAULT: { depth: 1 } };
const pico = (glob) => (input) => input.startsWith(glob);
pico.scan = (input) => ({ base: input.split('/')[0] });
pico.constants = constants;
function main(glob, options) { return pico(isObject(options) ? options.prefix + glob : glob); }
Object.assign(main, pico, undefined, { version: '4.0.7' });
main.makeRe = (glob) => new RegExp('^' + glob.replace(constants.REGEX_SLASH, '\\/'));
export default main;
"#,
    )
    .unwrap();
    let expression = r#"[match('src')('src/a.ts'), match('a', { prefix: 'src/' })('src/a.ts'), match.version, match.scan('src/b').base,
  match.makeRe('a/b').source, match.makeRe('a/b').test('a/bc'), match.constants.DEFAULT.depth, utils.isObject({}), utils.isObject(null),
  utils.constants.REGEX_SLASH.flags, utils.constants.DEFAULT === match.constants.DEFAULT]"#;
    let node = Command::new("node")
        .current_dir(tmp.path())
        .args([
            "--input-type=module",
            "-e",
            &format!("import match from './sp/utils.mjs'; import * as utils from './sp/utils.mjs'; process.stdout.write(JSON.stringify({expression}));"),
        ])
        .output()
        .unwrap();
    assert!(node.status.success(), "{}", String::from_utf8_lossy(&node.stderr));
    let expected: Value = serde_json::from_slice(&node.stdout).unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        format!(
            r#"
import {{ defineConfig, mutation }} from 'spacepress';
import match from './sp/utils.mjs';
import * as utils from './sp/utils.mjs';
const __probe = mutation({{}}, () => {expression}); export {{ __probe as probe }}; export default defineConfig({{ name: 'namespaces' }});
"#
        ),
    )
    .unwrap();
    let content = build_wp(tmp.path());
    let actual = php(
        r#"
require $argv[1];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), new \SpacePress\JsObject()));
"#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-namespaces/sp/app"),
        ],
    );
    assert_eq!(actual, expected);
    // The namespace object and the function with properties are never built in PHP.
    let functions =
        std::fs::read_to_string(content.join("plugins/spacepress-app-namespaces/sp/app/functions.php")).unwrap();
    assert!(!functions.contains("'version'"), "{functions}");

    for (declarations, handler, message, help) in [
        (
            "const o = { f: (n: number) => n };",
            "{ const copy = { ...o }; return 1; }",
            "`o` holds functions",
            "o.f(...)",
        ),
        (
            "const o = { f: (n: number) => n };",
            "{ o.f = (n: number) => n + 1; return 1; }",
            "`o` holds functions",
            "o.f(...)",
        ),
        (
            "const o = { f: (n: number) => n };",
            "o.missing",
            "`o.missing` doesn't exist",
            "",
        ),
        (
            "const o = { f: (n: number) => n };",
            "o.hasOwnProperty('f')",
            "reads an inherited property",
            "own property",
        ),
        (
            "function f() { return 1; } f.x = 1;",
            "typeof f",
            "function with properties",
            "f.x",
        ),
        (
            "function f() { return 1; } f.x = 1;",
            "f.name",
            "isn't supported on a function with properties",
            "name",
        ),
        (
            "function f() { return 1; } f.name = 'g';",
            "f()",
            "can't set `name` on a function",
            "aren't modeled",
        ),
        (
            "function f() { return 1; } const n = f.length;",
            "n",
            "reading `length` of a function",
            "aren't modeled",
        ),
        (
            "const target = Object.assign(1, {});",
            "target",
            "needs an object or function target",
            "plain object",
        ),
        (
            "function f() { return 1; }",
            "Object.assign({}, { a: 1 })",
            "unsupported overload of `Object.assign`",
            "build time only",
        ),
    ] {
        std::fs::write(tmp.path().join("spacepress.config.ts"), format!("import {{defineConfig, mutation}} from 'spacepress';\n{declarations}\nconst __probe = mutation({{}}, ()=>{handler}); export {{ __probe as probe }}; export default defineConfig({{ name:'namespaces' }});")).unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{report}");
        let d = &report["diagnostics"][0];
        assert!(d["message"].as_str().unwrap().contains(message), "{message}: {report}");
        assert!(d["location"].is_object(), "{report}");
        assert!(d["help"].as_str().unwrap_or("").contains(help), "{help}: {report}");
    }
}

/// Authored TypeScript runs `for await` only over sync iterables of settled values (SpacePress's own
/// promises or plain values). Values from imported JavaScript and async generators need the job
/// queue, which only imported JavaScript has, so they keep a located refusal.
#[test]
fn typed_for_await_accepts_only_settled_sync_iterables() {
    for (source, ok) in [
        (
            "const out: number[] = []; for await (const v of [1, 2]) out.push(v); return out;",
            true,
        ),
        (
            "const out: number[] = []; for await (const v of untyped()) out.push(v as number); return out;",
            false,
        ),
        (
            "async function* gen() { yield 1; } const out: number[] = []; for await (const v of gen()) out.push(v); return out;",
            false,
        ),
        // PromiseResolve adopts a thenable, so its element is not settled.
        (
            "const t = { then(resolve: (v: number) => void) { resolve(1); } }; const out: unknown[] = []; for await (const v of [t]) out.push(v); return out;",
            false,
        ),
        (
            "const out: unknown[] = []; for await (const v of [{ n: 1 }, null]) out.push(v); return out;",
            true,
        ),
        (
            "const t: { then: (resolve: (v: number) => void) => void } = { then: (resolve: (v: number) => void) => resolve(1) }; const out: unknown[] = []; for await (const v of [t]) out.push(v); return out;",
            false,
        ),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        write_app(
            tmp.path().join("sp/h.mjs"),
            "export function untyped() { return [1, 2]; }\n",
        )
        .unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!("import {{ defineConfig, mutation }} from 'spacepress';\nimport {{ untyped }} from './sp/h.mjs';\nconst __probe = mutation({{}}, async () => {{ {source} }}); export {{ __probe as probe }}; export default defineConfig({{ name: 'awaits' }});"),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(if ok { 0 } else { 1 }), "{source}: {report}");
        if !ok {
            assert!(
                report["diagnostics"][0]["message"]
                    .as_str()
                    .unwrap()
                    .contains("only work"),
                "{source}: {report}"
            );
        }
    }
}

/// Every refusal names what to write instead, so an author (often an agent) can act on it. Each
/// source here hits one `SpacePress code doesn't support ...` refusal; the diagnostic must carry a
/// location and non-empty help. Add a case whenever a refusal is added.
#[test]
fn language_refusals_carry_a_location_and_a_fix() {
    // (name, declarations, handler body, message, help): the handler reaches each construct so it
    // is compiled; the message (and help, when given) names this refusal and no other.
    let cases: &[(&str, &str, &str, &str, &str)] = &[
        (
            "with",
            "",
            "{ const o = { a: 1 }; with (o) { return a; } }",
            "doesn't support `with`",
            "",
        ),
        (
            "debugger",
            "",
            "{ debugger; return 1; }",
            "doesn't support `debugger`",
            "",
        ),
        (
            "this at module level",
            "const self = () => this;",
            "self()",
            "`this` at module level",
            "",
        ),
        ("enum", "enum Unit { Pcs, G }", "Unit.Pcs", "doesn't support `enum`", ""),
        (
            "namespace",
            "namespace N { export const x = 1; }",
            "N.x",
            "doesn't support namespaces",
            "",
        ),
        (
            "computed destructuring key",
            "",
            "{ const o: Record<string, number> = {}; const k = 'a'; const { [k]: v } = o; return v; }",
            "computed keys in destructuring",
            "",
        ),
        (
            "nested rest",
            "",
            "{ const a = [[1]]; const [...[x]] = a; return x; }",
            "nested rest patterns",
            "",
        ),
        ("array holes", "", "[1, , 2]", "array holes", ""),
        (
            "getters and setters",
            "",
            "({ get x() { return 1; } }).x",
            "getters and setters",
            "",
        ),
        (
            "generators",
            "function* g(): Generator<number> { yield 1; }",
            "[...g()]",
            "generators only work in imported JavaScript",
            "",
        ),
        (
            "delete of a variable",
            "",
            "{ let x = 1; return delete (x as unknown as { y?: number }); }",
            "`delete` of a variable",
            "",
        ),
        (
            "call signature",
            "type F = { (x: number): string };",
            "{ const f: F = (x: number) => String(x); return f(1); }",
            "call and construct signatures",
            "",
        ),
        (
            "dynamic import",
            "",
            "{ const m = import('./x'); return 1; }",
            "dynamic `import()`",
            "",
        ),
        (
            "this through a module namespace",
            "import * as ns from './sp/ns.mjs';",
            "ns.nsThis()",
            "through the module namespace `ns`",
            "",
        ),
        (
            "function with properties in a this receiver",
            "import { withHelper } from './sp/ns.mjs';",
            "withHelper.read()",
            "a function with properties (`withHelper.helper`)",
            "",
        ),
        (
            "methods calling each other without return types",
            "",
            "({ a() { return this.b(); }, b() { return this.a(); } }).a()",
            "has no field `a`",
            "call each other through `this`",
        ),
        (
            "handler reading this",
            "export const other = mutation({}, function () { return typeof this; });",
            "1",
            "without a receiver, so `this` is undefined",
            "",
        ),
        (
            "module-level literal method used apart from its object",
            "const api = { n: 1, f() { return this.n; } };",
            "{ const g = api.f; return g(); }",
            "using `api.f` apart from the object literal",
            "",
        ),
        (
            "module-level literal method copied onto another object",
            "const api = { n: 1, f() { return this.n; } }; const copy = { ...api, n: 2 };",
            "copy.f()",
            "using `copy.f` apart from the object literal",
            "",
        ),
        (
            "untyped this outside an object literal",
            "const api = { n: 1, f() { return this.n; } }; api.f = function () { return this.n; };",
            "api.f()",
            "`this` without a type in a function that isn't a method",
            "",
        ),
        (
            "module-level literal methods calling each other without return types",
            "const api = { a() { return this.b(); }, b() { return this.a(); } };",
            "api.a()",
            "has no field `a`",
            "`a` and `b` call each other through `this`",
        ),
        (
            "module-level literal method calling itself without a return type",
            "const api = { n: 1, fact(k: number, j: string) { return k ? this.n * this.fact(k - 1, j) : j.length; } };",
            "api.fact(2, 'a')",
            "has no field `fact`",
            "`fact` calls itself through `this`; annotate its return type, e.g. `fact(k: number, j: string): number`",
        ),
        (
            "three module-level methods in a cycle",
            "const api = { a() { return this.b(); }, b() { return this.c(); }, c() { return this.a(); } };",
            "api.a()",
            "has no field `a`",
            "a cycle through `this`; annotate the return type of `a`",
        ),
        (
            "three local methods in a cycle",
            "",
            "({ a() { return this.b(); }, b() { return this.c(); }, c() { return this.a(); } }).a()",
            "has no field `a`",
            "a cycle through `this`; annotate the return type of `a`",
        ),
        (
            "receiver-typed callback",
            "",
            "[1].map(function (this: { x: number }, value) { return this.x + value; })",
            "so `this` is undefined, not { x: number }",
            "",
        ),
        (
            "receiver-typed callback by reference",
            "function add(this: { x: number }, v: number) { return this.x + v; }",
            "[1].map(add)",
            "so `this` is undefined, not { x: number }",
            "capture the object",
        ),
        (
            "an annotated method's receiver does not type a nested ordinary function",
            "",
            "({ n: 2, f(this: { n: number }) { void this; function g() { return this.n; } return g(); } }).f()",
            "`this` without a type in a function that isn't a method",
            "declare it",
        ),
        (
            "this before super",
            "class A {} class B extends A { constructor(public n: number = (this as unknown as { n: number }).n) { super(); } }",
            "new B()",
            "before `super()` in a derived constructor",
            "",
        ),
    ];
    for (name, declarations, handler, message, fix) in cases {
        let tmp = tempfile::tempdir().unwrap();
        write_app(tmp.path().join("sp/ns.mjs"),
            "export function nsThis() { return typeof this; }\nfunction helper() { return 1; }\nhelper.x = 42;\nexport const withHelper = { helper, read() { return this.helper.x; } };\n",
        )
        .unwrap();
        std::fs::write(
            tmp.path().join("spacepress.config.ts"),
            format!("import {{ defineConfig, mutation }} from 'spacepress';\n{declarations}\nconst __probe = mutation({{}}, () => {handler}); export {{ __probe as probe }}; export default defineConfig({{}});\n"),
        )
        .unwrap();
        let (out, report) = checked(tmp.path());
        assert_eq!(out.status.code(), Some(1), "{name}: {report}");
        let diagnostic = &report["diagnostics"][0];
        assert!(
            diagnostic["location"]["line"].as_u64().is_some_and(|l| l >= 2),
            "{name}: {report}"
        );
        assert!(
            diagnostic["message"].as_str().unwrap_or("").contains(message),
            "{name}: {report}"
        );
        let help = diagnostic["help"].as_str().unwrap_or("");
        assert!(!help.trim().is_empty(), "{name}: refusal without a fix: {report}");
        assert!(help.contains(fix), "{name}: {report}");
    }
}

/// `.was()` and `was:` are removed in favor of forward-only `.column()` / `storageName`, and
/// an `existingTable` binding cannot change once adopted.
#[test]
fn was_renames_only_what_a_table_stores() {
    let tmp = tempfile::tempdir().unwrap();
    let build = |config: &str, entries: Vec<(String, Value)>| -> Result<spacepress::pipeline::Built, String> {
        std::fs::write(tmp.path().join("spacepress.config.ts"), config).unwrap();
        let program = spacepress::loader::load(&tmp.path().join("spacepress.config.ts")).map_err(|d| d.message)?;
        spacepress::pipeline::build(
            tmp.path(),
            &program,
            || spacepress::pipeline::Previous::from_entries(entries.clone()),
            |_| None,
        )
        .map_err(|ds| ds.into_iter().map(|d| d.message).collect::<Vec<_>>().join("\n"))
    };
    let refused = |config: &str| build(config, vec![]).err().unwrap_or_default();
    let head = "import { defineConfig, collection, table, f } from 'spacepress';";
    assert!(
        refused(&format!("{head} const posts = collection({{ title: f.text(), body: f.text().was('copy').optional() }}, {{ title: 'title' }}); export {{ posts }}; export default defineConfig({{}});"))
            .contains("`.was()`"),
    );
    assert!(
        refused(&format!("{head} const notes = table({{ meta: f.group({{ tag: f.text().was('label').optional() }}).optional() }}); export {{ notes }}; export default defineConfig({{}});"))
            .contains("`.was()`"),
    );
    // `was` on table() is refused: forward-only migrations keep physical table names via `storageName`.
    let first = build(
        &format!("{head} const notes = table({{}}); export {{ notes }}; export default defineConfig({{}});"),
        vec![],
    )
    .unwrap();
    let entries: Vec<(String, Value)> = first.migrations.iter().map(|m| (m.id.clone(), m.ops.clone())).collect();
    let was_table = build(
        &format!(
            "{head} const memos = table({{}}, {{ was: 'notes' }}); export {{ memos }}; export default defineConfig({{}});"
        ),
        entries.clone(),
    );
    assert!(was_table.err().unwrap_or_default().contains("`was` is gone"),);
    // Changing storageName onto an existingTable binding is refused.
    let onto = build(
        &format!(
            "{head} const memos = table({{}}, {{ storageName: 'notes', existingTable: 'sf_space_memos' }}); export {{ memos }}; export default defineConfig({{}});"
        ),
        entries.clone(),
    );
    assert!(onto.err().unwrap_or_default().contains("existingTable binding"),);
    // Keeping the same physical table under a new TS export via `storageName` needs no DDL rename or drop.
    let kept = build(
        &format!("{head} const memos = table({{}}, {{ storageName: 'notes' }}); export {{ memos }}; export default defineConfig({{}});"),
        entries,
    )
    .unwrap();
    assert!(
        kept.migrations.is_empty(),
        "expected no DDL migration when keeping storageName: {:?}",
        kept.migrations
    );
}

/// For each collection, global and action of an app, the schema in `sp/_generated/openapi.json` is the one the registered
/// Ability publishes (a row is the `-get` output, a create input the `-create` input, a patch the
/// `-update` input's `patch`). The apps cover every field type, a users kind, localized kinds and
/// relations.
#[test]
fn openapi_schemas_are_the_registered_ability_schemas() {
    for source in ["tests/fixtures/openapi", "examples/blog"] {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("app");
        copy_dir(&root().join(source), &project);
        let _ = std::fs::remove_dir_all(project.join(".sp"));
        let content = build_wp(&project);
        let program = spacepress::loader::load(&project.join("spacepress.config.ts")).unwrap();
        let built = spacepress::pipeline::build(
            &project,
            &program,
            || Ok(spacepress::pipeline::Previous::none()),
            |_| None,
        )
        .unwrap();
        let out = Command::new("php")
            .args(["-d", "memory_limit=512M"])
            .arg(root().join("tests/php/wp.php"))
            .arg("eval")
            .arg(&content)
            .arg(
                r#"
                $out = [];
                foreach (\SpacePress\Wp\Abilities\Register::operations() as $op) {
                    $out[$op['name']] = ['input' => $op['input'], 'output' => $op['output']];
                }
                echo json_encode($out), "\n";
                "#,
            )
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        let registered: Value =
            serde_json::from_str(String::from_utf8_lossy(&out.stdout).lines().next_back().unwrap()).unwrap();
        // An Ability's input also says `default: []`, so that core accepts a call with no input; that
        // is about the call, not the value.
        let input = |name: &str| {
            let mut schema = registered[name]["input"].clone();
            assert!(schema.is_object(), "{source}: no ability {name}");
            schema.as_object_mut().unwrap().remove("default");
            schema
        };
        let schema = &built.schema;
        let components = &built.openapi["components"]["schemas"];
        let app = spacepress::wordpress::abilities::kebab(&schema.name);
        let kebab = spacepress::wordpress::abilities::kebab;
        let mut compared = 0;
        for c in schema.collections.values() {
            let k = kebab(&c.table);
            let name = spacepress::client::type_name(&c.key);
            if c.api.get {
                assert_eq!(
                    spacepress::json_schema::row(c),
                    registered[format!("{app}/{k}-get")]["output"],
                    "{source}: the row of {}",
                    c.table
                );
                // The document's row is that schema; it only adds notes and the `with` relations.
                for (field, published) in spacepress::json_schema::row(c)["properties"].as_object().unwrap() {
                    let mut documented = components[&name]["properties"][field].clone();
                    if c.relations.contains_key(field) {
                        documented = documented["anyOf"][0].clone();
                    }
                    let documented = documented.as_object_mut().unwrap();
                    documented.remove("description");
                    documented.remove("x-spacepress-access");
                    assert_eq!(
                        &Value::Object(documented.clone()),
                        published,
                        "{source}: {}.{field}",
                        c.table
                    );
                }
                compared += 1;
            }
            if c.api.create {
                assert_eq!(
                    components[format!("{name}Insert")],
                    input(&format!("{app}/{k}-create")),
                    "{source}: {name}Insert"
                );
                compared += 1;
            }
            if c.api.update {
                // The API's PATCH body also carries the write's conditions, `_rev` and `takeover`
                // (docs/staged.md); the ability takes them beside `patch`, not inside it.
                let mut body = components[format!("{name}Patch")].clone();
                let ability = &registered[format!("{app}/{k}-update")]["input"]["properties"];
                for condition in ["_rev", "takeover"] {
                    let taken = body["properties"].as_object_mut().unwrap().remove(condition);
                    assert_eq!(
                        taken.map(|t| t["type"].clone()),
                        ability.get(condition).map(|a| a["type"].clone()),
                        "{source}: {name}Patch and the update ability take `{condition}` alike"
                    );
                }
                assert_eq!(body, ability["patch"], "{source}: {name}Patch");
                compared += 1;
            }
        }
        for key in schema.globals.keys() {
            let k = kebab(key);
            // The document's own operations for the global, as a client reads them.
            let path = &built.openapi["paths"][format!("/{key}")];
            let resolve = |schema: &Value| -> Value {
                match schema["$ref"].as_str() {
                    Some(reference) => built
                        .openapi
                        .pointer(reference.trim_start_matches('#'))
                        .unwrap()
                        .clone(),
                    None => schema.clone(),
                }
            };
            assert_eq!(
                resolve(
                    &path["get"]["responses"]["200"]["content"]["application/json"]["schema"]["properties"]["data"]
                ),
                registered[format!("{app}/global-{k}-get")]["output"],
                "{source}: the global {key}"
            );
            assert_eq!(
                resolve(&path["patch"]["requestBody"]["content"]["application/json"]["schema"]),
                input(&format!("{app}/global-{k}-update")),
                "{source}: the patch of the global {key}"
            );
            compared += 2;
        }
        for action in schema.actions.values() {
            assert_eq!(
                built.openapi["paths"][format!("/actions/{}", action.name)]["post"]["requestBody"]["content"]["application/json"]
                    ["schema"],
                input(&format!("{app}/{}", kebab(&action.name))),
                "{source}: the input of the action {}",
                action.name
            );
            compared += 1;
        }
        assert!(compared >= 10, "{source}: compared {compared} schemas");
    }
}

#[test]
fn node_crypto_and_web_crypto_match_node_through_generated_php() {
    node_builtin_cases("crypto-basic.mjs", &[], Some("crypto-oracle.mjs"));
    node_builtin_cases("subtle.mjs", &["keys/fixtures.mjs"], None);
}

#[test]
fn csv_and_money_helpers_run_through_compiled_actions() {
    let tmp = tempfile::tempdir().unwrap();
    write_app(tmp.path().join("spacepress.config.ts"), r#"
import { defineConfig, query } from "spacepress";
import { parseCsv as read, parseMinorUnits, formatMinorUnits } from "spacepress/server";
import type { MoneyFormat as Notation } from "spacepress/server";
export default defineConfig({ name: "input-helpers" });
export const csv = query({}, (_ctx, {text, delimiter}: {text: string; delimiter: string}) => read(text, delimiter));
export const measure = query({}, (_ctx, {text}: {text: string}) => {
    const rows = read(text, ",");
    return [rows.length, rows[0]?.length, rows[0]?.[0]?.length];
});
function minor(text: string, format: Notation): number { return parseMinorUnits(text, format); }
export const parse = query({}, (_ctx, {text, scale, decimal, group}: {text: string; scale: number; decimal: string; group: string}) =>
    minor(text, {scale, decimalSeparator: decimal, groupSeparator: group}));
export const display = query({}, (_ctx, {n, scale, decimal, group}: {n: number; scale: number; decimal: string; group: string}) =>
    formatMinorUnits(n, {scale, decimalSeparator: decimal, groupSeparator: group}));
"#).unwrap();
    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-input-helpers/sp/app");
    let emitted = std::fs::read_to_string(app.join("functions.php")).unwrap();
    for call in [
        "\\SpacePress\\Csv::parse(",
        "\\SpacePress\\Money::parse_minor_units(",
        "\\SpacePress\\Money::format_minor_units(",
    ] {
        assert!(emitted.contains(call), "{emitted}");
    }

    let mut inputs = Vec::new();
    let mut expected = Vec::new();
    let mut case = |action, input, output| {
        inputs.push(json!([action, input]));
        expected.push(output);
    };
    let invalid = json!({"status": 422, "code": "invalid_input"});
    case(
        "csv",
        json!({"text": "\u{feff}\"café\";b;\r\n\"x;\r\ny\"\"z\";;\r\n\r\n\"path\\\";end;", "delimiter": ";"}),
        json!([["café", "b", ""], ["x;\r\ny\"z", "", ""], [""], ["path\\", "end", ""]]),
    );
    case("csv", json!({"text": "", "delimiter": ","}), json!([]));
    case(
        "csv",
        json!({"text": "a\t\tb\n", "delimiter": "\t"}),
        json!([["a", "", "b"]]),
    );
    case(
        "csv",
        json!({"text": "a,\"unclosed\nb", "delimiter": ","}),
        json!([["a", "unclosed\nb"]]),
    );
    for delimiter in ["", "||", "é", "\"", "\r", "\n", "\0"] {
        case("csv", json!({"text": "x", "delimiter": delimiter}), invalid.clone());
    }
    // Exercise the exact inclusive limits without returning large payloads to the test runner.
    case("measure", json!({"text": "x".repeat(262144)}), json!([1, 1, 262144]));
    case("measure", json!({"text": "\n".repeat(4096)}), json!([4096, 1, 0]));
    case("measure", json!({"text": ",".repeat(65535)}), json!([1, 65536, 0]));
    for excess in ["x".repeat(262145), "\n".repeat(4097), ",".repeat(65536)] {
        case("measure", json!({"text": excess}), invalid.clone());
    }

    for (text, scale, decimal, group, minor, display) in [
        ("-1.234,5", 2, ",", ".", -123450_i64, "-1.234,50"),
        (
            "90071992547409.91",
            2,
            ".",
            ",",
            9007199254740991,
            "90,071,992,547,409.91",
        ),
        (
            "-90071992547409.91",
            2,
            ".",
            "",
            -9007199254740991,
            "-90071992547409.91",
        ),
        ("+01\u{202f}234", 0, ",", "\u{202f}", 1234, "1\u{202f}234"),
        ("000.000000000001", 12, ".", "", 1, "0.000000000001"),
        ("-0.00", 2, ".", "", 0, "0.00"),
        ("111.11", 2, ".", "", 11111, "111.11"),
    ] {
        case(
            "parse",
            json!({ "text": text, "scale": scale, "decimal": decimal, "group": group }),
            json!(minor),
        );
        case(
            "display",
            json!({ "n": minor, "scale": scale, "decimal": decimal, "group": group }),
            json!(display),
        );
        case(
            "parse",
            json!({ "text": display, "scale": scale, "decimal": decimal, "group": group }),
            json!(minor),
        );
    }
    for text in [
        "",
        ".1",
        "1.",
        "1.234",
        "1,23.00",
        "1,0000",
        "1234,567",
        "1e2",
        " 1",
        "1\n",
        "$1",
        "90071992547409.92",
        "-90071992547409.92",
    ] {
        case(
            "parse",
            json!({"text": text, "scale": 2, "decimal": ".", "group": ","}),
            invalid.clone(),
        );
    }
    for (scale, decimal, group) in [
        (json!(1.5), ".", ""),
        (json!(-1), ".", ""),
        (json!(13), ".", ""),
        (json!(2), ".", "."),
        (json!(2), "A", ","),
        (json!(2), ".", "-"),
    ] {
        case(
            "display",
            json!({"n": 0, "scale": scale, "decimal": decimal, "group": group}),
            invalid.clone(),
        );
    }
    for n in [
        json!(1.25),
        json!(9_007_199_254_740_992_i64),
        json!(-9_007_199_254_740_992_i64),
    ] {
        case(
            "display",
            json!({"n": n, "scale": 2, "decimal": ".", "group": ""}),
            invalid.clone(),
        );
    }
    case(
        "display",
        json!({"n": 9007199254740991.0, "scale": 2.0, "decimal": ".", "group": ""}),
        json!("90071992547409.91"),
    );

    let cases = tmp.path().join("cases.json");
    std::fs::write(&cases, serde_json::to_vec(&inputs).unwrap()).unwrap();
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $results = [];
        foreach (json_decode(file_get_contents($argv[3]), true, flags: JSON_THROW_ON_ERROR) as [$action, $input]) {
            $handler = '\\SpacePressApp\\' . $schema['actions'][$action]['handler'];
            try {
                $results[] = \SpacePress\Seam::toPhp($handler(new \SpacePress\JsObject(), new \SpacePress\JsObject($input)));
            } catch (\SpacePress\HttpError $e) {
                $results[] = ['status' => $e->status, 'code' => $e->errorCode];
            }
        }
        echo json_encode($results, JSON_THROW_ON_ERROR);
    "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &app,
            &cases,
        ],
    );
    assert_eq!(actual, json!(expected));
}

#[test]
fn authored_ts_promises_and_async_callbacks_match_js_semantics() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";

async function double(n: number): Promise<number> {
  const value = await Promise.resolve(n);
  return value * 2;
}

export const combinators = mutation({}, async () => {
  const [a, b] = await Promise.all([double(3), Promise.resolve("ok")]);
  const mapped = await Promise.all([1, 2, 3].map(async (x) => (await double(x)) + 1));
  const settled = await Promise.allSettled([
    double(4),
    Promise.reject(new Error("nope")),
  ]);
  let timerId: unknown;
  const raced = await Promise.race([
    new Promise<string>((resolve) => {
      timerId = setTimeout(() => resolve("slow"), 25);
    }),
    Promise.resolve("fast"),
  ]);
  clearTimeout(timerId);
  const anyVal = await Promise.any([
    Promise.reject(new Error("e1")),
    double(5),
  ]);
  const { promise, resolve } = Promise.withResolvers<string>();
  resolve("resolved-via-deferred");
  const deferred = await promise;
  const chained = await Promise.resolve(10)
    .then((n) => n + 5)
    .then(async (n) => (await double(n)))
    .finally(() => {});
  const recovered = await Promise.reject(new Error("fail")).catch(() => "caught");
  const isPromise = double(1) instanceof Promise;
  let reassigned = Promise.resolve(1);
  reassigned = Promise.resolve(2);
  const reassignedVal = await reassigned;
  const settledStrings = await Promise.allSettled([
    Promise.resolve("hi"),
    Promise.reject(new Error("no")),
  ]);
  const upperSettled: string[] = [];
  for (const r of settledStrings) {
    if (r.status === "fulfilled") {
      upperSettled.push(r.value.toUpperCase());
    }
  }
  await Promise.resolve();
  return {
    pair: [a, b],
    mapped,
    settled: settled.map((s) => (s.status === "fulfilled" ? s.value : "rejected")),
    raced,
    anyVal,
    deferred,
    chained,
    recovered,
    isPromise,
    reassignedVal,
    upperSettled,
  };
});

export default defineConfig({ name: "ts-promises" });
"#,
    )
    .unwrap();

    let content = build_wp(tmp.path());
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['combinators']['handler'];
        echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null])));
        "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-ts-promises/sp/app"),
        ],
    );
    assert_eq!(
        actual,
        json!({
            "pair": [6, "ok"],
            "mapped": [3, 5, 7],
            "settled": [8, "rejected"],
            "raced": "fast",
            "anyVal": 10,
            "deferred": "resolved-via-deferred",
            "chained": 30,
            "recovered": "caught",
            "isPromise": true,
            "reassignedVal": 2,
            "upperSettled": ["HI"],
        })
    );

    // Typed Promise calls reject unsupported spread arguments and structural thenables.
    for (body, expected_msg) in [
        (
            "const empty: never[] = []; const d = Promise.withResolvers<number>(...empty); return d.promise;",
            "spread arguments aren't supported",
        ),
        (
            "const t = { then: (resolve: (n: number) => void) => { resolve(7); }, label: 'ok' }; const x = await Promise.resolve(t); return x.label.toUpperCase();",
            "custom thenable objects aren't supported",
        ),
        ("Promise.resolve(1); return 0;", "this async call isn't awaited"),
    ] {
        let bad = tempfile::tempdir().unwrap();
        std::fs::write(
            bad.path().join("spacepress.config.ts"),
            format!("import {{ defineConfig, mutation }} from 'spacepress';\nexport const probe = mutation({{}}, async () => {{ {body} }});\nexport default defineConfig({{ name: 'bad-promise' }});"),
        )
        .unwrap();
        let (out, report) = checked(bad.path());
        assert_eq!(out.status.code(), Some(1), "{body}: {report}");
        assert!(
            report["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["message"].as_str().unwrap_or("").contains(expected_msg)),
            "expected '{expected_msg}' for `{body}`, got: {report}"
        );
    }
}

#[test]
fn authored_ts_promises_for_await_awaits_promise_elements() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";

async function sumPromises(items: Promise<number>[]): Promise<number> {
  let total = 0;
  for await (const n of items) {
    total += n;
  }
  return total;
}

export const probe = mutation({}, async () => {
  const items: Promise<number>[] = [Promise.resolve(7)];
  const awaited: number[] = [];
  const types: string[] = [];
  for await (const n of items) {
    awaited.push(n);
    types.push(typeof n);
  }

  const mixed: (Promise<number> | number)[] = [Promise.resolve(10), 20];
  const mixedOut: number[] = [];
  for await (const n of mixed) {
    mixedOut.push(n + 1);
  }

  const plain: number[] = [1, 2, 3];
  const plainOut: number[] = [];
  for await (const n of plain) {
    plainOut.push(n);
  }

  const helperSum = await sumPromises([Promise.resolve(3), Promise.resolve(4)]);

  return { awaited, types, mixedOut, plainOut, helperSum };
});

export default defineConfig({ name: "ts-for-await-promises" });
"#,
    )
    .unwrap();

    let content = build_wp(tmp.path());
    let actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
        echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null])));
        "#,
        &[
            &content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &content.join("plugins/spacepress-app-ts-for-await-promises/sp/app"),
        ],
    );
    assert_eq!(
        actual,
        json!({
            "awaited": [7],
            "types": ["number"],
            "mixedOut": [11, 21],
            "plainOut": [1, 2, 3],
            "helperSum": 7,
        })
    );
}

#[test]
fn authored_ts_fetch_supports_abort_signal_streaming_bodies_and_try_catch() {
    let dir = root().join("tests/differential");
    let mut origin = Command::new("node")
        .arg(dir.join("host-origin.mjs"))
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let mut port = String::new();
    std::io::BufRead::read_line(&mut std::io::BufReader::new(origin.stdout.take().unwrap()), &mut port).unwrap();
    let port = port.trim().to_string();

    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";

export const probe = mutation({}, async () => {
  const base = process.env.HOST_URL ?? "";

  // 1. Concurrent Promise.all over fetch() in authored TS.
  const [r1, r2] = await Promise.all([
    fetch(base + "/json"),
    fetch(base + "/text", { method: "POST", body: new Uint8Array([104, 105]) }),
  ]);
  const j1 = (await r1.json()) as { hello: string };
  const t2 = await r2.text();

  // 2. AbortSignal in fetch() caught as AbortError in try/catch.
  let abortedName = "";
  try {
    await fetch(base + "/json", { signal: AbortSignal.abort() });
  } catch (e) {
    abortedName = (e as Error).name;
  }

  // 3. Bad URL fetch() caught as TypeError in try/catch.
  let badUrlName = "";
  try {
    await fetch("http://insecure.example/");
  } catch (e) {
    badUrlName = (e as Error).name;
  }

  // 4. FormData and Blob bodies.
  const form = new FormData();
  form.append("k", "v");
  form.append("f", new Blob(["abc"], { type: "text/plain" }), "a.txt");
  const rForm = await fetch(base + "/text", { method: "POST", body: form });
  const formBody = await rForm.text();

  const rBlob = await fetch(base + "/text", { method: "POST", body: new Blob(["blob-data"], { type: "text/plain" }) });
  const blobBody = await rBlob.text();

  // 5. Streaming res.body via getReader().
  const rStream = await fetch(base + "/json");
  const reader = rStream.body!.getReader();
  const decoder = new TextDecoder();
  let streamed = "";
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    streamed += decoder.decode(step.value) as string;
  }

  return {
    hello: j1.hello,
    uint8Text: t2,
    abortedName,
    badUrlName,
    formHasField: formBody.includes("name=\"k\"") && formBody.includes("filename=\"a.txt\""),
    blobBody,
    streamed,
    bodyUsed: rStream.bodyUsed,
  };
});

export default defineConfig({ name: "ts-fetch-async" });
"#,
    )
    .unwrap();

    let content = build_wp(tmp.path());
    let out = Command::new("php")
        .args([
            "-r",
            r#"
require $argv[1];
require $argv[3];
$schema = require $argv[2] . '/schema.php';
require $argv[2] . '/functions.php';
$fn = '\\SpacePressApp\\' . $schema['actions']['probe']['handler'];
echo \SpacePress\Js::jsonStringify($fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null])));
"#,
        ])
        .arg(content.join("plugins/spacepress-runtime/sp/bootstrap.php"))
        .arg(content.join("plugins/spacepress-app-ts-fetch-async/sp/app"))
        .arg(dir.join("host-wp-http.php"))
        .env("HOST_URL", format!("https://origin.example:{port}"))
        .output()
        .unwrap();
    let _ = origin.kill();
    let _ = origin.wait();
    assert!(
        out.status.success(),
        "stdout: {}\nstderr: {}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let actual: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(
        actual,
        json!({
            "hello": "world",
            "uint8Text": "POST hi",
            "abortedName": "AbortError",
            "badUrlName": "TypeError",
            "formHasField": true,
            "blobBody": "POST blob-data",
            "streamed": "{\"hello\":\"world\"}",
            "bodyUsed": true,
        })
    );
}

#[test]
fn js_primitives_width_subtyping_and_sourcemaps_work() {
    let tmp = tempfile::tempdir().unwrap();
    // Helper module to verify multi-file PHP -> TS source-mapped stack traces.
    write_app(
        tmp.path().join("sp/lib/helper.ts"),
        concat!(
            "export class AppError extends Error {\n",
            "  code: string;\n",
            "  constructor(code: string, message: string) {\n",
            "    super(message);\n",
            "    this.name = 'AppError';\n",
            "    this.code = code;\n",
            "  }\n",
            "}\n",
            "\n",
            "export function failPlain(msg: string): string {\n",
            "  const err = new Error(msg);\n",
            "  return err.stack;\n",
            "}\n",
            "\n",
            "export function failCustom(msg: string): string {\n",
            "  const err = new AppError('E_TEST', msg);\n",
            "  return err.stack;\n",
            "}\n",
        ),
    )
    .unwrap();

    std::fs::write(
        tmp.path().join("spacepress.config.ts"),
        r#"
import { defineConfig, mutation } from "spacepress";
import { failPlain, failCustom } from "./sp/lib/helper";

// Build-time eval.rs pure builtins: JSON.parse, JSON.stringify, Error, BigInt.
const PARSED = JSON.parse('{"label":"café","count":3}') as { label: string; count: number };
const SERIALIZED = JSON.stringify({ a: 1, b: [true, null] }, null, 2);
const BUILD_ERR = new TypeError("build-time-check");
const BUILD_ERR_INFO = [BUILD_ERR.name, BUILD_ERR.message, BUILD_ERR instanceof Error, BUILD_ERR instanceof TypeError];
const BIG_SUM = 9007199254740993n + BigInt("100");
const BIG_MASKED = BigInt.asUintN(8, 257n);

// Structural width subtyping: wider variables/returns satisfy narrower targets.
type HasId = { id: number };
type User = { id: number; name: string };
function readId(item: HasId): number {
  return item.id;
}
function makeUser(id: number, name: string): User {
  return { id, name };
}

const __probe = mutation({}, () => {
  // 1. Non-ASCII /i regexes and Unicode property escapes.
  const regex = [
    /café/i.test("CAFÉ"),
    /É/iu.test("é"),
    /\p{Lu}/u.test("Ω"),
    /\p{Letter}+/u.test("Привет"),
    /\p{Script=Greek}/u.test("λ"),
    /\P{Nd}/u.test("a"),
    /\p{Assigned}/u.test("€"),
  ];

  // 2. Math.* libm functions with ECMA-262 guards.
  const math = [
    Math.abs(Math.sin(Math.PI / 2) - 1) < 1e-12,
    Math.abs(Math.cos(0) - 1) < 1e-12,
    Math.abs(Math.tan(Math.PI / 4) - 1) < 1e-12,
    Math.abs(Math.atan2(1, 1) - Math.PI / 4) < 1e-12,
    Math.abs(Math.hypot(3, 4) - 5) < 1e-12,
    Math.cbrt(1000) === 10,
    Math.log2(8) === 3,
    Math.log10(1000) === 3,
    Math.abs(Math.log1p(0)) === 0,
    Math.abs(Math.expm1(0)) === 0,
    Math.imul(0xffffffff, 5) === -5,
    Math.clz32(1) === 31,
    Math.abs(Math.pow(2.5, 3.2) - (2.5 ** 3.2)) < 1e-12,
    isNaN(Math.asin(2)),
    isNaN(Math.log(-1)),
  ];

  // 3. Full Date API.
  const d = new Date(Date.UTC(2024, 2, 15, 10, 30, 45, 123));
  const local = new Date(2024, 0, 2, 3, 4, 5, 6);
  d.setUTCFullYear(2025);
  d.setUTCMonth(5);
  d.setUTCDate(20);
  const date = [
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
    d.getUTCMilliseconds(),
    d.getUTCDay(),
    d.toUTCString(),
    Date.parse("2024-03-15T10:30:45.123Z") === Date.UTC(2024, 2, 15, 10, 30, 45, 123),
    local.getFullYear(),
    local.getMonth(),
    local.getDate(),
    typeof d.getTimezoneOffset(),
    d.toDateString().includes("2025"),
  ];

  // 4. Intl.* API + toLocaleString + localeCompare.
  const nf = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const dtf = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  const col = new Intl.Collator("en-US", { sensitivity: "base" });
  const pr = new Intl.PluralRules("en-US");
  const intl = [
    nf.format(1234.5),
    dtf.format(new Date(Date.UTC(2024, 2, 15))),
    col.compare("a", "A"),
    pr.select(1),
    pr.select(2),
    "a".localeCompare("b", "en-US") < 0,
    (1234.5).toLocaleString("en-US"),
  ];

  // 5. Build-time eval values captured into runtime.
  const buildTime = [
    PARSED.label,
    PARSED.count,
    SERIALIZED.includes('\n  "a": 1'),
    BUILD_ERR_INFO,
    BIG_SUM.toString(),
    BIG_MASKED.toString(),
  ];

  // 6. Structural width subtyping.
  const u: User = makeUser(42, "Ada");
  const narrowed: HasId = u;
  const fromReturn: HasId = makeUser(7, "Grace");
  const width = [readId(u), readId(narrowed), readId(fromReturn), readId({ ...u })];

  // 7. PHP -> TS source-mapped stack traces.
  const plainStack = failPlain("boom");
  const customStack = failCustom("kaboom");

  return { regex, math, date, intl, buildTime, width, plainStack, customStack };
});

export { __probe as probe };
export default defineConfig({ name: "phase1b" });
"#,
    )
    .unwrap();

    let content = build_wp(tmp.path());
    let app = content.join("plugins/spacepress-app-phase1b/sp/app");
    assert!(
        app.join("functions.map.php").is_file(),
        "expected sp/app/functions.map.php to be emitted alongside functions.php"
    );

    let result = php(
        r#"date_default_timezone_set('UTC');require $argv[1];$schema=require $argv[2].'/schema.php';require $argv[2].'/functions.php';$fn='\SpacePressApp\\'.$schema['actions']['probe']['handler'];echo \SpacePress\Js::jsonStringify($fn());"#,
        &[&content.join("plugins/spacepress-runtime/sp/bootstrap.php"), &app],
    );

    assert_eq!(result["regex"], json!([true, true, true, true, true, true, true]));
    assert_eq!(
        result["math"],
        json!([
            true, true, true, true, true, true, true, true, true, true, true, true, true, true, true
        ])
    );
    assert_eq!(
        result["date"],
        json!([
            2025,
            5,
            20,
            10,
            30,
            45,
            123,
            5,
            "Fri, 20 Jun 2025 10:30:45 GMT",
            true,
            2024,
            0,
            2,
            "number",
            true
        ])
    );
    assert_eq!(
        result["intl"],
        json!(["$1,234.50", "03/15/2024", 0, "one", "other", true, "1,234.5"])
    );
    assert_eq!(
        result["buildTime"],
        json!([
            "café",
            3,
            true,
            ["TypeError", "build-time-check", true, true],
            "9007199254741093",
            "1"
        ])
    );
    assert_eq!(result["width"], json!([42, 42, 7, 42]));

    let plain_stack = result["plainStack"].as_str().unwrap();
    assert!(plain_stack.starts_with("Error: boom\n"), "plain stack: {plain_stack}");
    assert!(
        plain_stack.contains("sp/lib/helper.ts:11"),
        "expected helper.ts:11 frame in plain stack, got:\n{plain_stack}"
    );
    assert!(
        plain_stack.contains("spacepress.config.ts:"),
        "expected spacepress.config.ts frame in plain stack, got:\n{plain_stack}"
    );
    assert!(
        !plain_stack.contains("functions.php"),
        "compiled PHP path should not leak in stack:\n{plain_stack}"
    );

    let custom_stack = result["customStack"].as_str().unwrap();
    assert!(
        custom_stack.starts_with("AppError: kaboom\n"),
        "custom stack: {custom_stack}"
    );
    assert!(
        custom_stack.contains("sp/lib/helper.ts:16"),
        "expected helper.ts:16 frame in custom stack, got:\n{custom_stack}"
    );
    assert!(
        !custom_stack.contains("functions.php"),
        "compiled PHP path should not leak in custom stack:\n{custom_stack}"
    );

    // Fresh object literals MUST still reject excess properties (matching tsc).
    let fresh_tmp = tempfile::tempdir().unwrap();
    std::fs::write(
        fresh_tmp.path().join("spacepress.config.ts"),
        r#"
import { defineConfig, mutation } from "spacepress";
type HasId = { id: number };
function readId(item: HasId): number { return item.id; }
export const bad = mutation({}, () => readId({ id: 1, extra: "nope" }));
export default defineConfig({ name: "freshcheck" });
"#,
    )
    .unwrap();
    let (out, report) = checked(fresh_tmp.path());
    assert_eq!(
        out.status.code(),
        Some(1),
        "fresh object literal excess prop should be rejected: {report}"
    );
}

#[test]
fn direct_async_lowering_elides_fibers_and_preserves_js_promise_semantics() {
    // 1. Non-suspending async page + async server component + async helpers + sync DB calls:
    //    must emit 0 JsJobs::async / 0 JsJobs::await / 0 JsJobs::run, and render identically in PHP.
    let direct_tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(direct_tmp.path().join("sp/app")).unwrap();
    std::fs::create_dir_all(direct_tmp.path().join("sp/components")).unwrap();
    std::fs::write(
        direct_tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, f, query, table } from "spacepress";

export const posts = table({
  title: f.text(),
});

async function formatTitle(raw: string): Promise<string> {
  return raw.trim().toUpperCase();
}

async function fact(n: number): Promise<number> {
  return n <= 1 ? 1 : n * (await fact(n - 1));
}

async function mayFail(boom: boolean): Promise<string> {
  if (boom) throw new Error("direct-boom");
  return "ok";
}

export const summary = query({ access: "anyone" }, async () => {
  const formatted = await formatTitle("  hello world  ");
  const nested = await formatTitle(await mayFail(false));
  const f5 = await fact(5);
  let caught = "none";
  try {
    await mayFail(true);
  } catch (e) {
    caught = e instanceof Error ? e.message : "other";
  }
  return { formatted, nested, f5, caught };
});

export default defineConfig({ name: "direct-async" });
"#,
    )
    .unwrap();
    std::fs::write(
        direct_tmp.path().join("sp/components/Badge.tsx"),
        r#"async function label(text: string): Promise<string> {
  return `[${text}]`;
}

export async function Badge({ text }: { text: string }) {
  const out = await label(text);
  return <span className="badge">{out}</span>;
}
"#,
    )
    .unwrap();
    std::fs::write(
        direct_tmp.path().join("sp/app/page.tsx"),
        r#"import type { PageProps } from "spacepress/app";
import { Badge } from "../components/Badge";

async function heading(prefix: string): Promise<string> {
  return `${prefix}: Home`;
}

export default async function HomePage({ db }: PageProps) {
  const items = await db.posts.list({ columns: { id: true, title: true } });
  const h = await heading("Site");
  return (
    <main>
      <h1>{h}</h1>
      <Badge text={`count=${items.length}`} />
    </main>
  );
}
"#,
    )
    .unwrap();

    let direct_content = build_wp(direct_tmp.path());
    let direct_app = direct_content.join("plugins/spacepress-app-direct-async/sp/app");
    let mut direct_php = std::fs::read_to_string(direct_app.join("functions.php")).unwrap();
    let direct_chunks = direct_app.join("chunks");
    if direct_chunks.is_dir() {
        for entry in std::fs::read_dir(&direct_chunks).unwrap() {
            let p = entry.unwrap().path();
            if p.extension().and_then(|e| e.to_str()) == Some("php") {
                direct_php.push_str(&std::fs::read_to_string(p).unwrap());
            }
        }
    }
    assert!(
        !direct_php.contains("JsJobs::async("),
        "non-suspending async app must emit 0 JsJobs::async calls:\n{direct_php}"
    );
    assert!(
        !direct_php.contains("JsJobs::await("),
        "non-suspending async app must emit 0 JsJobs::await calls:\n{direct_php}"
    );
    assert!(
        !direct_php.contains("JsJobs::run("),
        "non-suspending async app must emit 0 JsJobs::run calls:\n{direct_php}"
    );
    assert!(
        direct_php.contains("Html::syncComponent("),
        "non-suspending async server component should lower to Html::syncComponent:\n{direct_php}"
    );

    let direct_actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $fn = '\\SpacePressApp\\' . $schema['actions']['summary']['handler'];
        $summary = $fn(new \SpacePress\JsObject(), \SpacePress\Seam::ctx(['user' => null]));
        $badge = '\\SpacePressApp\\' . $schema['components']['components/Badge.tsx#Badge'];
        $html = \SpacePress\Html::child($badge(new \SpacePress\JsObject(['text' => 'hi'])));
        echo \SpacePress\Js::jsonStringify(new \SpacePress\JsObject([
            'summary' => $summary,
            'badgeHtml' => $html,
        ]));
        "#,
        &[
            &direct_content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &direct_app,
        ],
    );
    assert_eq!(
        direct_actual,
        json!({
            "summary": {
                "formatted": "HELLO WORLD",
                "nested": "OK",
                "f5": 120,
                "caught": "direct-boom",
            },
            "badgeHtml": "<span class=\"badge\">[hi]</span>",
        })
    );

    // 2. Mixed app:
    //    - Non-suspending async helper without `await` called BOTH with `await` (from a direct caller)
    //      AND without `await` (`const p = helper()`, `Promise.all`, `.then`, `instanceof Promise`,
    //      and throwing helper caught via `.catch()`): uses zero-Fiber Promise wrapper (no JsJobs::async
    //      on the helper) while preserving full Promise semantics!
    //    - Suspending async function (new Promise, setTimeout, Promise.all, .js module):
    //      still uses JsJobs::async / JsJobs::await / JsJobs::run and preserves exact microtask ordering!
    let mixed_tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(mixed_tmp.path().join("sp")).unwrap();
    std::fs::write(
        mixed_tmp.path().join("sp/ext.js"),
        "export async function fromJs(x) { return x + 1; }\n",
    )
    .unwrap();
    std::fs::write(
        mixed_tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation } from "spacepress";
import { fromJs } from "./sp/ext.js";

async function pureAsync(n: number): Promise<number> {
  return n * 3;
}

async function throwingPure(msg: string): Promise<string> {
  throw new Error(msg);
}

async function helperWithAwait(log: string[]): Promise<string> {
  log.push("before-await");
  const v = await pureAsync(2);
  log.push("after-await");
  return `v=${v}`;
}

// Direct caller: immediately awaits pureAsync -> must stay 0-Fiber / 0-JsJobs.
export const directCaller = mutation({}, async () => {
  return await pureAsync(7);
});

// Promise-observing caller: calls pureAsync, throwingPure, & helperWithAwait WITHOUT immediate await.
export const promiseCaller = mutation({}, async () => {
  const p1 = pureAsync(10);
  const isPromise = p1 instanceof Promise;
  const viaThen = await p1.then((v) => v + 2);
  const pair = await Promise.all([pureAsync(4), pureAsync(5)]);

  // Throwing async helper called without await MUST return a rejected Promise (not throw sync).
  const pErr = throwingPure("async-reject");
  let syncAfterThrow = false;
  syncAfterThrow = true;
  const caughtMsg = await pErr.catch((e) => (e instanceof Error ? "caught:" + (e as Error).message : "unknown"));

  // Async helper containing an `await` called without immediate await MUST yield at its await
  // before running code after the await (ES2019 microtask interleaving).
  const interleave: string[] = [];
  const pInterleave = helperWithAwait(interleave);
  interleave.push("after-call");
  const interleaveVal = await pInterleave;

  // Microtask ordering with setTimeout + new Promise + imported .js async module.
  const order: string[] = [];
  const pMicro = Promise.resolve().then(() => {
    order.push("micro");
  });
  const timerVal = await new Promise<string>((resolve) => {
    setTimeout(() => {
      order.push("timer");
      resolve("tick");
    }, 1);
  });
  await pMicro;
  const jsVal = await fromJs(41);

  return {
    isPromise,
    viaThen,
    pair,
    syncAfterThrow,
    caughtMsg,
    interleave,
    interleaveVal,
    timerVal,
    order,
    jsVal,
  };
});

export default defineConfig({ name: "mixed-async" });
"#,
    )
    .unwrap();

    let mixed_content = build_wp(mixed_tmp.path());
    let mixed_app = mixed_content.join("plugins/spacepress-app-mixed-async/sp/app");
    let mixed_php = std::fs::read_to_string(mixed_app.join("functions.php")).unwrap();

    // `pure_async` and `throwing_pure` have no `await` so they use zero-Fiber try/catch wrappers
    // (`pure_async__sync` / `throwing_pure__sync`), NOT `JsJobs::async`.
    assert!(
        mixed_php.contains("function pure_async__sync("),
        "pureAsync should emit direct __sync body:\n{mixed_php}"
    );
    assert!(
        !mixed_php.contains("pure_async__body"),
        "pureAsync must not allocate a Fiber __body:\n{mixed_php}"
    );
    assert!(
        !mixed_php.contains("throwing_pure__body"),
        "throwingPure must not allocate a Fiber __body:\n{mixed_php}"
    );
    // `directCaller` calls `pure_async__sync` directly without JsJobs::run or JsJobs::async.
    assert!(
        !mixed_php.contains("action__direct_caller__root"),
        "directCaller must not be wrapped in JsJobs::run:\n{mixed_php}"
    );
    assert!(
        mixed_php.contains("\\SpacePressApp\\pure_async__sync( 7 )")
            || mixed_php.contains("\\SpacePressApp\\pure_async__sync(7)"),
        "directCaller should invoke pure_async__sync directly:\n{mixed_php}"
    );
    // `promiseCaller` DOES suspend and MUST keep JsJobs::run + JsJobs::async + JsJobs::await.
    assert!(
        mixed_php.contains("action__promise_caller__root"),
        "promiseCaller must be wrapped in JsJobs::run:\n{mixed_php}"
    );
    assert!(
        mixed_php.contains("JsJobs::async(") && mixed_php.contains("JsJobs::await("),
        "suspending code must retain JsJobs::async and JsJobs::await:\n{mixed_php}"
    );

    let mixed_actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $direct = '\\SpacePressApp\\' . $schema['actions']['directCaller']['handler'];
        $prom = '\\SpacePressApp\\' . $schema['actions']['promiseCaller']['handler'];
        $ctx = \SpacePress\Seam::ctx(['user' => null]);
        echo \SpacePress\Js::jsonStringify(new \SpacePress\JsObject([
            'direct' => $direct(new \SpacePress\JsObject(), $ctx),
            'promise' => $prom(new \SpacePress\JsObject(), $ctx),
        ]));
        "#,
        &[
            &mixed_content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &mixed_app,
        ],
    );
    assert_eq!(
        mixed_actual,
        json!({
            "direct": 21,
            "promise": {
                "isPromise": true,
                "viaThen": 32,
                "pair": [12, 15],
                "syncAfterThrow": true,
                "caughtMsg": "caught:async-reject",
                "interleave": ["before-await", "after-call", "after-await"],
                "interleaveVal": "v=6",
                "timerVal": "tick",
                "order": ["micro", "timer"],
                "jsVal": 42,
            }
        })
    );

    // 3. Review-driven soundness regressions:
    //    (a) User string literals and JSX text containing internal placeholder spellings
    //        (`/*__SP_ASYNC_FN_0__*/`, `/*__SP_AWAIT_0__*/`, `/*__SP_JSX_COMP_0__*/`) must be
    //        preserved verbatim with no corruption or recursive expansion.
    //    (b) A suspending caller that ONLY `await`s a throwing no-`await` async helper must still
    //        preserve ES2019 microtask order (`["fail", "micro", "caught"]`).
    //    (c) A synchronous root calling an unawaited throwing `async` class method must still be
    //        wrapped in `JsJobs::run` so the unhandled rejection is thrown rather than swallowed.
    let edge_tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(edge_tmp.path().join("sp/components")).unwrap();
    std::fs::write(
        edge_tmp.path().join("sp/components/TokenEcho.tsx"),
        r#"export async function TokenEcho({ note }: { note: string }) {
  return <p>{"/*__SP_ASYNC_FN_0__*/ /*__SP_AWAIT_0__*/ /*__SP_JSX_COMP_0__*/"}|{note}</p>;
}
"#,
    )
    .unwrap();
    std::fs::write(
        edge_tmp.path().join("spacepress.config.ts"),
        r#"import { defineConfig, mutation, query } from "spacepress";

async function echoToken(s: string): Promise<string> {
  return `${s}|/*__SP_ASYNC_FN_0__*/ /*__SP_AWAIT_0__*/ /*__SP_JSX_COMP_0__*/\nline2`;
}

export const tokenLiteral = query({ access: "anyone" }, async () => {
  const single = await echoToken("/*__SP_ASYNC_FN_0__*/ /*__SP_AWAIT_0__*/ /*__SP_JSX_COMP_0__*/");
  return single;
});

async function failAwaitedOnly(log: string[]): Promise<string> {
  log.push("fail");
  throw new Error("sync-async-fail");
}

export const suspendingAwaitsThrowingHelper = mutation({}, async () => {
  const log: string[] = [];
  const p = Promise.resolve().then(() => {
    log.push("micro");
  });
  try {
    await failAwaitedOnly(log);
  } catch {
    log.push("caught");
  }
  await p;
  return log;
});

class Box {
  async fail(): Promise<void> {
    throw new Error("class-unhandled");
  }
}

export const unhandledClassMethod = mutation({}, () => {
  const _p = new Box().fail();
  return "swallowed";
});

export default defineConfig({ name: "async-edge-cases" });
"#,
    )
    .unwrap();

    let edge_content = build_wp(edge_tmp.path());
    let edge_app = edge_content.join("plugins/spacepress-app-async-edge-cases/sp/app");
    let edge_actual = php(
        r#"
        require $argv[1];
        $schema = require $argv[2] . '/schema.php';
        require $argv[2] . '/functions.php';
        $ctx = \SpacePress\Seam::ctx(['user' => null]);

        $tokenFn = '\\SpacePressApp\\' . $schema['actions']['tokenLiteral']['handler'];
        $tokenOut = $tokenFn(new \SpacePress\JsObject(), $ctx);

        $compFn = '\\SpacePressApp\\' . $schema['components']['components/TokenEcho.tsx#TokenEcho'];
        $compHtml = \SpacePress\Html::child($compFn(new \SpacePress\JsObject(['note' => '/*__SP_AWAIT_0__*/'])));

        $orderFn = '\\SpacePressApp\\' . $schema['actions']['suspendingAwaitsThrowingHelper']['handler'];
        $orderOut = $orderFn(new \SpacePress\JsObject(), $ctx);

        $classFn = '\\SpacePressApp\\' . $schema['actions']['unhandledClassMethod']['handler'];
        $classErr = 'none';
        try {
            $classFn(new \SpacePress\JsObject(), $ctx);
        } catch (\SpacePress\JsError $e) {
            $classErr = $e->getMessage();
        }

        echo \SpacePress\Js::jsonStringify(new \SpacePress\JsObject([
            'tokenOut' => $tokenOut,
            'compHtml' => $compHtml,
            'orderOut' => $orderOut,
            'classErr' => $classErr,
        ]));
        "#,
        &[
            &edge_content.join("plugins/spacepress-runtime/sp/bootstrap.php"),
            &edge_app,
        ],
    );
    assert_eq!(
        edge_actual,
        json!({
            "tokenOut": "/*__SP_ASYNC_FN_0__*/ /*__SP_AWAIT_0__*/ /*__SP_JSX_COMP_0__*/|/*__SP_ASYNC_FN_0__*/ /*__SP_AWAIT_0__*/ /*__SP_JSX_COMP_0__*/\nline2",
            "compHtml": "<p>/*__SP_ASYNC_FN_0__*/ /*__SP_AWAIT_0__*/ /*__SP_JSX_COMP_0__*/|/*__SP_AWAIT_0__*/</p>",
            "orderOut": ["fail", "micro", "caught"],
            "classErr": "class-unhandled",
        })
    );
}
