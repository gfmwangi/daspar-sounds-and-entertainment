# Documentation Index

This documentation describes the repository implementation. Hosting configuration and live service health can change independently; confirm those with the authorized service owner before operational actions.

## Start here

- [Project overview and quick start](../README.md)
- [Customer business information and requirements register](CUSTOMER_BUSINESS_INFORMATION.md)
- [Local installation and development](LOCAL_SETUP.md)
- [Contribution expectations](../CONTRIBUTING.md)
- [Security policy](../SECURITY.md)

## Customer and business reference

- [Customer business information and requirements register](CUSTOMER_BUSINESS_INFORMATION.md): official identity, location, products, services, delivery, contacts, hours, policies, branding, and owner questions

## Technical reference

- [Architecture](ARCHITECTURE.md): browser, API, database, integrations, and trust boundaries
- [Database](DATABASE.md): entities, relationships, seeding, and migration history
- [API](API.md): actual routes, access requirements, request behavior, and response semantics
- [Administrator guide](ADMIN_GUIDE.md): owner setup, catalogue, inquiries, account recovery, and image cleanup

## Operations

- [Deployment](DEPLOYMENT.md): build artifacts, host requirements, HTTPS, PostgreSQL, and first-owner setup
- [Backups and restoration](BACKUPS_AND_RESTORATION.md): encryption, verification, destructive restore, and recovery drills
- [Changelog](../CHANGELOG.md): documentation and project changes

## Source of truth

When a guide conflicts with the code, use the implementation and update the documentation. Primary implementation references include `package.json`, `.env.example`, `server/config.js`, `server/app.js`, `server/routes/`, `server/db/`, `server/scripts/`, `client/src/`, and `test/`.

No product photographs are presented as application screenshots. Genuine screenshots may be added later with explicit labels and without sensitive data.
