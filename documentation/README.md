# ProdWatch documentation

ProdWatch tracks what a business holds at each warehouse and what leaves the shelf at checkout. Owners and staff share a catalog and movement history within an isolated workspace. The web interface supports English and Spanish.

| If you want to… | Start here |
| --- | --- |
| Set up a workspace, receive the first delivery, sell an item and check the result | [Using ProdWatch](guides/using-prodwatch.md) |
| Understand today's capabilities and the regional expansion requirements | [Product requirements](specs/PRD.md) |
| Follow a request from a screen through the API to the database | [System architecture](specs/ARCHITECTURE.md) |
| Run the application, test a change or find deployment instructions | [Tech stack and verification](specs/TECH_STACK.md) |
| Design a screen that works in English and Spanish | [Visual language](specs/AESTHETICS.md) |
| Integrate a client or inspect a response | [REST API reference](../backend/API.md) |
| Configure a database or check the applied schema | [Supabase setup](database/supabase-setup.md), [schema reference](database/schema.md), [migration guide](../migrations/flyway/README.md), [database verification](database/verification.md) |
| Read the original product and architecture notes | [Original product brief](archive/original-product-brief.md), [Initial architecture](archive/initial-architecture.md) |

The guides describe the application in this source tree. Use the hosting service's deployed revision and a smoke check to identify what is running in a particular environment.
