#!/usr/bin/env bash
# Runs the database rule tests against a local Postgres 16 (no Supabase needed).
# Usage: PGHOST=/path/to/socket PGPORT=5432 PGUSER=postgres ./run_tests.sh
set -euo pipefail
cd "$(dirname "$0")/.."
psql -qc 'drop database if exists bb_test' -c 'create database bb_test'
psql -d bb_test -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_test -q -v ON_ERROR_STOP=1 -f tests/holds_test.sql 2>&1 | grep -E '^psql:.*NOTICE:  ok|ALL HOLD TESTS PASSED|FAIL|ERROR' | sed 's/^psql:[^ ]* NOTICE:  //'
psql -qc 'drop database if exists bb_brick' -c 'create database bb_brick'
psql -d bb_brick -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_brick -q -v ON_ERROR_STOP=1 -f tests/brick_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL BRICK TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_stores' -c 'create database bb_stores'
psql -d bb_stores -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_stores -q -v ON_ERROR_STOP=1 -f tests/stores_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL STORE TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_apply' -c 'create database bb_apply'
psql -d bb_apply -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_apply -q -v ON_ERROR_STOP=1 -f tests/applications_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL APPLICATION TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_weekly' -c 'create database bb_weekly'
psql -d bb_weekly -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_weekly -q -v ON_ERROR_STOP=1 -f tests/weekly_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL WEEKLY TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_discord' -c 'create database bb_discord'
psql -d bb_discord -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_discord -q -v ON_ERROR_STOP=1 -f tests/discord_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL DISCORD TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_ask' -c 'create database bb_ask'
psql -d bb_ask -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_ask -q -v ON_ERROR_STOP=1 -f tests/ask_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL ASK TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_own' -c 'create database bb_own'
psql -d bb_own -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_own -q -v ON_ERROR_STOP=1 -f tests/own_claims_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL OWN CLAIM TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_round2' -c 'create database bb_round2'
psql -d bb_round2 -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_round2 -q -v ON_ERROR_STOP=1 -f tests/round2_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL ROUND 2 TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_round3' -c 'create database bb_round3'
psql -d bb_round3 -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_round3 -q -v ON_ERROR_STOP=1 -f tests/round3_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL ROUND 3 TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_round4' -c 'create database bb_round4'
psql -d bb_round4 -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql >/dev/null 2>&1
psql -d bb_round4 -q -v ON_ERROR_STOP=1 -f tests/round4_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL ROUND 4 TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -d bb_round4 -q -v ON_ERROR_STOP=1 -f round5.sql -f tests/round5_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL ROUND 5 TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
psql -qc 'drop database if exists bb_round6' -c 'create database bb_round6'
psql -d bb_round6 -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql -f round5.sql -f round6.sql -f round6.sql >/dev/null 2>&1
psql -d bb_round6 -q -v ON_ERROR_STOP=1 -f tests/round6_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL ROUND 6 TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'

psql -qc 'drop database if exists bb_round7' -c 'create database bb_round7'
psql -d bb_round7 -q -v ON_ERROR_STOP=1 -f tests/stubs.sql -f schema.sql -f brick.sql -f seller_invites.sql -f stores.sql -f seller_applications.sql -f page_views.sql -f weekly_summary.sql -f discord.sql -f ask.sql -f own_claims.sql -f round2.sql -f round3.sql -f round4.sql -f round5.sql -f round6.sql -f tests/keep_old.sql -f round7.sql -f round7.sql >/dev/null 2>&1
psql -d bb_round7 -q -v ON_ERROR_STOP=1 -f tests/round7_test.sql 2>&1 | grep -E 'NOTICE:  ok|ALL ROUND 7 TESTS PASSED|FAIL|ERROR' | sed 's/^.*NOTICE:  //'
