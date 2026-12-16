---
uid: zr_d0b2392cf818d42828f0
title: Core
description: Data modeling, queries, access rules, server functions, jobs, routes, and TSX rendering.
order: 2
status: published
publishedAt: 2026-11-21T09:03:00.000Z
---
An app can keep articles in WordPress and store bookings in SQL tables.
Define both in TypeScript, then use the same `db` API to read them in a page or
change them in a mutation.

<CardGroup cols={2}>
<Card title="Schema & Storage" icon="database" href="/docs/core/schema-and-storage">
Choose where records live, define relationships, and review the SQL a build generates.
</Card>

<Card title="Queries & Access Control" icon="shield-check" href="/docs/core/queries-and-access">
Filter and paginate results. Decide which rows and fields each visitor can read.
</Card>

<Card title="Queries, Mutations, Jobs & Routes" icon="workflow" href="/docs/core/actions-jobs-routes">
Validate input, write a transaction, and queue work that runs after commit.
</Card>

<Card title="Pages, Layouts & Islands" icon="layout-grid" href="/docs/core/pages-and-islands">
Render HTML in PHP, submit forms without JavaScript, and add interactive components where you need them.
</Card>
</CardGroup>
