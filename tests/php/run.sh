#!/usr/bin/env bash
# Runs the PHP runtime suites. Usage: tests/php/run.sh [js|db|schema|sql|blog|auth|images|files ...]
#
# Pure suites (js, env, query, schema, sql, images, vendor) need PHP alone. The WordPress suites (db, blog, guard, search, searchable,
# auth, identity_callback, connectors, jobs, webhooks, realtime, live, files, media, locales, sync, sync_notrash, markdown, spam, harness, staged, taxonomy) boot a real WordPress on SQLite in-process (tests/php/wp.php):
# WordPress core and the pinned plugins are downloaded once into tests/wp/cache (SP_WP_CACHE
# overrides); the site itself lives in a temp dir per suite. SP_WP_KEEP=1 keeps it afterwards.
set -euo pipefail
cd "$(dirname "$0")"
PHP="${PHP:-php}"
status=0
suites=("$@")
[ ${#suites[@]} -eq 0 ] && suites=(js bigint env fetch crypto query content_blocks three_tier_frontend deployments db destructive_migrations schema field_validation runtimeschema sql blog auth jobs mail abilities search searchable webhooks realtime live images files identity_callback connectors media locales sync sync_notrash vendor boundary markdown spam harness staged coediting core_shape guard taxonomy trash git_dispatch install_marker brand_upgrade brand_upgrade_identity brand_upgrade_cron storage_engine storage_hardening postmeta_shadow page_reads columns mcp_boot admin_boot contributor_editor admin_home admin_hosted admin_home_fallback admin_screens users_admin theme_styles security_hardening ultra_perf)
for s in "${suites[@]}"; do
  case "$s" in
    js) "$PHP" -d zend.assertions=1 js_parity.php || status=1
        "$PHP" -d zend.assertions=1 wasm_async_test.php || status=1 ;;
    env) "$PHP" -d zend.assertions=1 bootstrap_test.php || status=1
         "$PHP" -d zend.assertions=1 env_test.php || status=1
         "$PHP" -d zend.assertions=1 host_test.php || status=1 ;;
    fetch|crypto|query|schema|field_validation|sql|images|boundary|bigint|brand_upgrade_cron|content_blocks|three_tier_frontend) "$PHP" -d zend.assertions=1 "${s}_test.php" || status=1 ;;
    runtimeschema) "$PHP" -d zend.assertions=1 runtimeschema_corpus.php || status=1
                   "$PHP" -d zend.assertions=1 -d memory_limit=512M runtimeschema_test.php || status=1 ;;
    realtime) "$PHP" -d zend.assertions=1 -d memory_limit=512M realtime_test.php || status=1
              "$PHP" -d zend.assertions=1 -d memory_limit=512M realtime_comments_test.php || status=1 ;;
    deployments|db|destructive_migrations|blog|auth|jobs|mail|abilities|search|searchable|webhooks|live|files|identity_callback|connectors|media|locales|sync|sync_notrash|markdown|spam|harness|staged|coediting|core_shape|guard|taxonomy|trash|git_dispatch|install_marker|brand_upgrade|brand_upgrade_identity|storage_engine|storage_hardening|postmeta_shadow|page_reads|columns|mcp_boot|admin_boot|contributor_editor|admin_home|admin_home_fallback|admin_screens|users_admin|theme_styles|security_hardening|ultra_perf) "$PHP" -d zend.assertions=1 -d memory_limit=512M "${s}_test.php" || status=1 ;;
    admin_hosted)
      "$PHP" -d zend.assertions=1 -d memory_limit=512M admin_hosted_test.php || status=1
      "$PHP" -d zend.assertions=1 -d memory_limit=512M admin_hosted_test.php embedded || status=1 ;;
    vendor)
      "$PHP" -d zend.assertions=1 vendor_drift.php || status=1
      "$PHP" runtime_lint.php || status=1
      "$PHP" -d zend.assertions=1 autoload_test.php || status=1
      ;;
    *) echo "unknown suite: $s" >&2; exit 2 ;;
  esac
done
exit $status
