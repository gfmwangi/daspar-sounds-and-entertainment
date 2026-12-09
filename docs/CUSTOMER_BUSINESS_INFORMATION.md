# DASPAR Customer Business Information

This document records the business information available in the project for developers and operators. It distinguishes customer-provided or customer-confirmed facts from website implementation, developer planning, and unconfirmed assumptions.

## Evidence rules

- **Customer-source evidence:** statements explicitly supplied or confirmed in project material, such as the README, customer-facing website copy, or comments in the supplied catalogue source.
- **Implementation evidence:** facts observed in source code or assets. These prove what the website currently shows or implements, not that the business owner approved it.
- **Not customer evidence:** developer plans, planned features, test descriptions, or deployment preferences. These are not treated as customer approvals.

When this document cannot establish a business fact, it states **Not Provided** or **Needs Customer Confirmation** and lists a question for the owner.

## 1. Business Identity

### Official name

**DASPAR Sounds & Entertainment** is the official name used throughout the repository, website metadata, and supplied logo text.

### Business description and nature

DASPAR is described as a dealer in electronics and public-address (PA) systems. It offers quality and affordable goods and technical services, with countrywide delivery across Kenya.

### Services

The project documents seven service areas:

1. PA systems
2. Sound engineering
3. Installation and maintenance
4. CCTV installation
5. Speaker repair
6. Electrical and electronics maintenance
7. Electrical engineering

Source: [README.md](../README.md), [client/services.html](../client/services.html), and [client/index.html](../client/index.html).

### Background and history

No business founding date, ownership history, years in operation, major milestones, or descriptive company history is provided.

### Objectives

No separate business objectives document or owner-approved statement of strategic objectives is available.

### Target customers

No explicit target-customer profile is provided. The website may serve customers needing electronics, PA systems, sound systems, musical instruments, electrical equipment, CCTV, maintenance, or delivery. This is an inferred audience from the catalogue and services, not a customer-approved segmentation statement.

## 2. Physical Business Location

The documented shop location is:

- **Building:** Strowburg Building
- **Floor:** Ground Floor
- **Landmark:** Next to Safaricom Main Office
- **Area:** Eldoret CBD
- **Town:** Eldoret
- **County:** Not provided
- **Full postal address:** Not provided
- **Street number or postal code:** Not provided
- **Map coordinates or map link:** Not provided

Customers are welcome for walk-in visits.

Sources: [README.md](../README.md), [client/delivery.html](../client/delivery.html), and [client/contact.html](../client/contact.html).

## 3. Products and Services

### Product categories supplied

The customer-supplied working catalogue contains 10 categories:

1. Audio Mixers & Powered Mixers
2. Speakers & Sound Systems
3. Microphones & Wireless Microphone Systems
4. Musical Instruments
5. Audio Connectors & Accessories
6. Amplifiers & Power Equipment
7. Electrical Accessories & Protection
8. Equipment Cases
9. TVs & Displays
10. Water Pumps

Source: [client/src/data/products.js](../client/src/data/products.js).

### Specific products

The working catalogue contains 30 products:

| Category | Products |
| --- | --- |
| Audio Mixers & Powered Mixers | Pro-Mixers; Pro-Mixer; OMAX 4 Channel Powered Mixer; OMAX 8-Channel Powered Mixer |
| Speakers & Sound Systems | Ceiling Speakers; Full Range Speaker; Mid Range Speaker; Speaker Driver / Bare Speaker; Nexo Speakers |
| Microphones & Wireless Microphone Systems | BNK 902 Wireless Microphone; BNK 8400 Wireless Microphones; BNK Coded Microphones; Sennheiser Coded Microphone; Sennheiser SKM 9000 Wireless Microphone; X35 Dual Wireless Microphone; SKM 9200 Wireless Microphone |
| Musical Instruments | 5PCS Drumsets; 7PCS Drumsets; Electric/Acoustic Guitars; Yamaha Keyboards |
| Audio Connectors & Accessories | 8MM Mono Jackpins |
| Amplifiers & Power Equipment | Power Amplifiers; Power Generators |
| Electrical Accessories & Protection | 1.5MM–2.5 Extension Cord; 50/100 Metres Extension Cord; Automatic Voltage Regulator; Fridge/TV Guard |
| Equipment Cases | 12U/16U Flight Case |
| TVs & Displays | Android Smart TV (43-inch and 55-inch VITRON sizes) |
| Water Pumps | Electric/Solar Water Pumps |

Descriptions and specifications are in [client/src/data/products.js](../client/src/data/products.js). The source comments state that every currently listed product was confirmed available and that prices are inquiry-based. This is documented availability and pricing arrangement evidence, but the owner should confirm whether live stock changes still need to be maintained through the administrator catalogue.

### Technical availability

The catalogue source sets each listed product to `in_stock`. The comment explicitly says the client confirmed every currently listed product as available. This must not be interpreted as a real-time inventory guarantee.

### Product pricing

No fixed product prices are provided. The website asks visitors to contact DASPAR for current prices and delivery information. The catalogue must not display fixed prices until the owner supplies them.

## 4. Delivery and Collection

### Delivery

- Countrywide delivery across Kenya is confirmed.
- Customers can contact DASPAR for destination-specific delivery options and charges.
- Delivery timing and charges depend on the arrangement for the customer's location.
- Delivery fees are not provided.
- Delivery timelines are not provided.
- Minimum order values or order thresholds are not provided.
- Nationwide delivery areas beyond "Kenya-wide" are not itemized.
- Delivery restrictions and exclusions are not provided.
- Installation included with delivery is not documented.

Sources: [README.md](../README.md), [client/delivery.html](../client/delivery.html), and [client/products.html](../client/products.html).

### Physical collection

Customers are welcome to visit the shop at Strowburg Building, Ground Floor, next to Safaricom Main Office, Eldoret CBD.

The project does not provide separate collection hours, a collection confirmation process, pickup fees, or pre-payment requirements.

## 5. Contact and Communication Channels

### Telephone

- `+254 706 892 739`
- `+254 745 494 350`

Source: [README.md](../README.md) and [client/contact.html](../client/contact.html).

### WhatsApp

`+254 745 494 350` is the documented WhatsApp number.

The website opens direct WhatsApp conversations using prefilled product or general inquiry text. This is separate from the website contact form.

### Email

`dasparent@outlook.com` is the documented business email. It is used for email links and, where configured, as the default contact recipient in environment documentation.

Source: [README.md](../README.md), [client/contact.html](../client/contact.html), [client/src/catalog.js](../client/src/catalog.js), and [.env.example](../.env.example).

### Social media

The website links Instagram: `https://www.instagram.com/daspar_entertainment/` with handle `@daspar_entertainment`.

No Facebook, TikTok, X/Twitter, YouTube, LinkedIn, or other social account is documented.

### Website addresses

- GitHub Pages customer website: `https://gfmwangi.github.io/daspar-sounds-and-entertainment/`
- GitHub repository: `gfmwangi/daspar-sounds-and-entertainment`
- Approved hosted architecture: GitHub Pages customer frontend, Render Express/API and administrator pages, and Neon PostgreSQL.

The final customer-facing host and exact Render domain require owner/operational confirmation. Source: [GITHUB_PAGES.md](../GITHUB_PAGES.md) and [docs/DEPLOYMENT.md](DEPLOYMENT.md).

### Inquiry channels

- **Direct WhatsApp:** opens a conversation with DASPAR and includes prefilled product or general inquiry text.
- **Telephone:** direct voice call links.
- **Email:** direct mailto links for general or product inquiries.
- **Website contact form:** submits name, email, subject, and message to the backend. The application stores the inquiry in PostgreSQL and attempts to notify DASPAR through configured Resend settings. This is a separate channel from direct WhatsApp.

The website must not claim that a form inquiry was delivered to an inbox unless the provider and database behavior confirm the relevant state. Source: [client/contact.html](../client/contact.html), [client/src/contact.js](../client/src/contact.js), and [server/routes/public.js](../server/routes/public.js).

## 6. Operating Hours

### Published business and inquiry hours

- Monday–Friday: 8:00 AM–7:00 PM
- Saturday: 9:00 AM–6:30 PM
- Sunday: Closed

Source: [README.md](../README.md) and [client/contact.html](../client/contact.html).

### Public holidays

No public-holiday schedule or special closure policy is provided.

### Special instructions

No after-hours service policy, appointment-only arrangement, or separate shop-versus-inquiry hours are provided. The document's "Business inquiry hours" label should not be expanded into a claim that the physical shop follows different or additional rules without confirmation.

## 7. Business Policies and Customer Conditions

No approved policies for the following have been found:

- Payment methods
- Deposits or prepayment
- Cash on delivery
- M-Pesa or bank transfer details
- Order confirmation process
- Product reservations
- Cancellation policy
- Returns
- Exchanges
- Refunds
- Manufacturer or shop warranties
- Guarantee terms
- Installation warranty
- Delivery damage or loss procedure
- Special order handling
- Defective product handling
- Customer support escalation
- Price validity period

The absence of a policy in the project does not mean a policy does not exist. It means the owner must approve and provide it before it is published.

## 8. Customer-Approved Website and Branding Requirements

### Brand identity

The supplied brand is DASPAR, with the wordmark `SOUNDS & ENTERTAINMENT`. The project includes two logo assets:

- [client/public/assets/logo/logo-1.jpeg](../client/public/assets/logo/logo-1.jpeg)
- [client/public/assets/logo/logo-2-alternate.jpeg](../client/public/assets/logo/logo-2-alternate.jpeg)

The first logo is used as the primary website brand image and fallback. The website uses supplied DASPAR catalogue and product photography. Genuine application screenshots are not currently documented; product photographs must not be substituted for screenshots.

### Approved visual direction

The implementation uses a polished blue-and-white business presentation with deep blue navigation/content surfaces, white/light-blue content areas, restrained cards, and a modern technical-service style.

The exact hex palette is implementation evidence in [client/src/styles.css](../client/src/styles.css), not necessarily a separate owner-approved brand manual:

- Deep navy: `#102f5e`, `#123b78`, `#174a91`
- Brand blue: `#1d5fc4`, `#2e72d2`
- Light blue: `#eaf2ff`, `#f3f7fe`
- White: `#fff`
- Ink: `#17345e`

Status: **Needs Customer Confirmation** that this exact palette is the final approved brand identity. The plan describes an existing blue-and-white palette and supplied logos as requirements, but an owner-approved brand guide has not been identified.

### Website sections

The website includes or implements:

- Home
- Products/catalogue
- Services
- Delivery information
- Contact and inquiry form
- Mobile navigation
- Product detail gallery
- WhatsApp and email inquiries
- Administrator login, setup, dashboard, and account recovery pages

These are repository implementation evidence. Customer approval should be confirmed for branding and any future new sections before development.

### Features requested or implemented

The project explicitly implements or contains requirements for:

- Searchable/filterable product catalogue
- Product detail views
- Direct WhatsApp and email inquiries
- Countrywide delivery information
- Physical-shop and contact information
- Website inquiry form
- Administrator product management
- Saved inquiries in a protected dashboard
- First-owner-only setup
- Password recovery and emergency recovery key
- Image upload and cleanup management
- Mobile-responsive pages

Only catalogue visibility, direct inquiry channels, and the listed public pages are clearly evidenced as customer-facing business requirements. Authentication and dashboard features are project/software requirements and should not be described as customer-facing features unless the owner confirms otherwise.

### Features excluded or not implemented

No public customer account or checkout/payment flow is implemented. No public administrator registration is implemented. The project explicitly restricts administrator registration to a private first-owner setup and private CLI where used. Product prices are intentionally inquiry-based rather than fixed in the catalogue.

These are implementation or project requirements, not proof of an owner-approved customer policy. Confirmation is needed for whether web checkout, customer accounts, reservations, or online payment will be offered later.

## 9. Customer Requirements Register

| Requirement or business detail | Customer-provided information | Source/evidence | Status |
| --- | --- | --- | --- |
| Official name | DASPAR Sounds & Entertainment | README and all website headings/meta | **Confirmed** |
| Business nature | Dealers in electronics and public-address systems | README and [client/index.html](../client/index.html) | **Confirmed** |
| Business description | Quality and affordable goods and technical services | README and customer-facing page copy | **Confirmed** |
| Countrywide delivery | Delivery is available across Kenya | README and delivery page | **Confirmed** |
| Services | PA, sound engineering, installation/maintenance, CCTV, speaker repair, electrical/electronics maintenance, electrical engineering | README and [client/services.html](../client/services.html) | **Confirmed** |
| Physical shop | Strowburg Building, Ground Floor, next to Safaricom Main Office, Eldoret CBD | README and public pages | **Confirmed** |
| Walk-in visits | Customers are welcome | README and delivery/contact pages | **Confirmed** |
| Town | Eldoret | Location copy | **Confirmed** |
| County | No county identified | No supporting evidence found | **Not Provided** |
| Full postal address | Building and landmark are supplied, but street/postal details are absent | README and contact page | **Partially Confirmed** |
| Working catalogue | 30 products across 10 categories | [client/src/data/products.js](../client/src/data/products.js) | **Confirmed** |
| Pro-Mixer specifications | 8-, 12-, and 16-channel options or 12-channel console where named | Catalogue source | **Partially Confirmed** |
| Android Smart TV details | 43-inch and 55-inch VITRON sizes | Catalogue source comments | **Confirmed** |
| Fixed product prices | No published prices; current price is requested through inquiry | Catalogue and page copy | **Confirmed** |
| Product availability | The listed products were confirmed available, but stock must remain live | Catalogue source comment | **Partially Confirmed** |
| Delivery charges | Destination-specific charges; no amounts provided | Delivery page | **Partially Confirmed** |
| Delivery timelines | Timing depends on destination; no durations provided | Delivery page | **Not Provided** |
| Collection process | Physical walk-in shop; no formal pickup process provided | Public page copy | **Partially Confirmed** |
| Business telephone numbers | +254 706 892 739 and +254 745 494 350 | README and contact page | **Confirmed** |
| WhatsApp number | +254 745 494 350 | README and website links | **Confirmed** |
| Business email | dasparent@outlook.com | README and website links | **Confirmed** |
| Instagram | @daspar_entertainment | Website contact/footer links | **Needs Customer Confirmation** |
| Other social accounts | None found | Repository search | **Not Provided** |
| Public website address | GitHub Pages URL is present | GITHUB_PAGES.md and canonical URLs | **Confirmed** |
| Final Render domain | Architecture approved; exact public Render domain not established here | Deployment documentation | **Needs Customer Confirmation** |
| Monday–Friday hours | 8:00 AM–7:00 PM | README and contact page | **Confirmed** |
| Saturday hours | 9:00 AM–6:30 PM | README and contact page | **Confirmed** |
| Sunday status | Closed | README and contact page | **Confirmed** |
| Public-holiday hours | None provided | No supporting evidence found | **Not Provided** |
| Payment methods | None provided | No customer-facing policy found | **Not Provided** |
| Returns and exchanges | None provided | No supporting evidence found | **Not Provided** |
| Refund policy | None provided | No supporting evidence found | **Not Provided** |
| Warranties and guarantees | None provided | No supporting evidence found | **Not Provided** |
| Reservations | No policy provided | No supporting evidence found | **Not Provided** |
| Order confirmation | No policy provided | No supporting evidence found | **Not Provided** |
| Delivery restrictions | None provided | No supporting evidence found | **Not Provided** |
| Customer support hours or escalation | Not provided beyond general inquiry hours | Website copy | **Partially Confirmed** |
| Blue-and-white visual identity | Deep blue and white presentation is implemented | Stylesheet and plan | **Needs Customer Confirmation** |
| Supplied logo assets | logo-1.jpeg and logo-2-alternate.jpeg available | Client assets | **Confirmed** |
| Product imagery | Supplied catalogue photographs available | Client product assets | **Confirmed** |
| Website sections | Home, catalogue, services, delivery, contact | Public website files | **Confirmed** |
| Website inquiry form | Implemented for name, email, subject, and message | Website and API | **Confirmed** |
| Direct WhatsApp inquiry | Implemented with prefilled text | Website and catalogue | **Confirmed** |
| Public checkout/payment | Not implemented or documented | Repository and website | **Needs Customer Confirmation** |
| Public customer accounts | Not implemented | Public routes | **Needs Customer Confirmation** |
| Public administrator registration | Explicitly excluded | Project security requirements | **Needs Customer Confirmation** |
| App or website screenshot | No genuine application screenshot is established in this repository | Repository assets/docs | **Not Provided** |
| Business history | No history or founding information found | No supporting evidence found | **Not Provided** |
| Business objectives | No objectives found | No supporting evidence found | **Not Provided** |
| Target customer profile | No explicit profile found | No supporting evidence found | **Not Provided** |

## 10. Owner Confirmation Questions

The new developer should ask the authorised DASPAR owner to confirm or provide:

1. Can the official name, county, full street address, and postal details be published exactly as approved?
2. Is the Instagram account correct and owner-approved, and are there any additional social accounts?
3. Is Eldoret the only physical branch, and should the map location be added?
4. Are collection hours and a formal shop-pickup process required?
5. What are delivery fees, timelines, covered towns or counties, exclusions, and minimum orders?
6. Are any public holidays or exceptional operating-hour changes required?
7. What payment methods are accepted, and are deposits, cash on delivery, M-Pesa, or bank transfer supported?
8. What are the order-confirmation and product-reservation rules?
9. What are the return, exchange, refund, warranty, and defective-product policies?
10. Is delivery charged by weight, distance, order value, or a separate arrangement?
11. Are prices fixed, negotiated, or always inquiry-based? Who may publish or update prices?
12. Is the 30-product live catalogue complete and all items currently available, or will other products be added?
13. Which product descriptions and specifications are approved, and should any unverified technical details be removed?
14. Is the blue-and-white palette final, or does the owner have an approved brand guide or alternate palette?
15. Which logo variant is primary, and may both supplied logos be used?
16. Are product photographs approved for commercial website use and for replacement by Cloudinary uploads?
17. Which public website sections are required, and are there any sections or features to exclude?
18. Is online payment, customer accounts, product reservations, or checkout required later?
19. Is the website contact form the preferred method for stored inquiries, or should customers be directed primarily to WhatsApp or telephone?
20. What are the exact approved Render and final customer-domain URLs, and should the GitHub Pages customer site remain as a preview or transition site?
21. How should the owner confirm and verify the exact Instagram, telephone, email, and business-hour details if they change?
22. What evidence should be used by the developer to distinguish a confirmed business requirement from a developer or project assumption?

## 11. Developer Handling Rules

- Do not publish missing prices or invent delivery fees, timelines, warranty terms, or payment methods.
- Do not display real-time availability unless the database and owner workflow confirm live stock.
- Do not change the official location, business hours, contact channels, logo, or palette without owner approval.
- Do not describe public checkout, public customer accounts, or product reservations as available features unless the owner explicitly confirms them.
- Do not describe synthetic tests or implementation planning as completed customer approval or production operation.
- Keep direct WhatsApp and telephone channels separate from the stored website inquiry form.
- Use the requirements register status values consistently when future owner-provided evidence changes a fact.
