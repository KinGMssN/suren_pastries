# Suren Pastries - Project Analysis Report

## 1. Project Overview

Suren Pastries is a full-stack bakery and food ordering web application for a Visakhapatnam pastry and restaurant business. The project provides a public storefront, menu and cart, customer accounts, customized-cake requests, delivery workflows, an administrator dashboard, and optional Razorpay online payments.

The application is primarily server-rendered with Flask/Jinja2 and uses vanilla HTML, CSS, and JavaScript for browser behavior.

**Primary technologies**

- Python 3.12
- Flask 3.0.3
- Flask-SQLAlchemy 3.1.1 / SQLAlchemy
- Flask-Login 0.6.3
- Flask-Cors 4.0.1
- Flask-Limiter 3.9.2 with Redis support
- Flask-WTF 1.2.1 / CSRFProtect
- Jinja2 templates
- SQLite for local development
- PostgreSQL 16 for Docker and production
- psycopg 3.2.10
- Redis for production rate-limit storage
- Razorpay Checkout and Orders API
- Vanilla JavaScript, HTML5, and CSS
- pytest 9.2.0
- Docker Compose
- Vercel serverless deployment

No Node.js package manifest or frontend build system is present. Browser assets are plain static files served directly by Flask.

## 2. Inventory

Excluding `.venv`, Git metadata, and Python cache directories:

- 25 Python files
- 16 Jinja/HTML templates
- 14 JavaScript files
- 11 CSS files
- 7 pytest files
- 51 test functions
- 1 SQLite database
- 1 CSV menu source
- 1 Docker Compose file
- 1 Vercel configuration

## 3. Directory Structure

```text
suren_pastries-main/
├── app/
│   ├── __init__.py          Flask application factory and global middleware
│   ├── auth.py              TOTP second-factor verification
│   ├── extensions.py        Flask extension instances
│   ├── menu_data.py         Generated menu and team seed data
│   ├── models.py            SQLAlchemy models
│   ├── permissions.py       Admin role decorators
│   └── blueprints/
│       ├── main.py          Public page routes
│       ├── api.py           Customer, checkout, admin, and delivery APIs
│       └── admin.py         Admin login and dashboard routes
│   ├── templates/           Jinja2 templates
│   │   └── admin/           Admin login and dashboard templates
│   └── static/
│       ├── css/             Page and component stylesheets
│       ├── images/          Static images
│       └── js/              Browser-side application behavior
├── migrations/
│   └── runner.py            Custom versioned database migrations
├── scripts/
│   ├── build_menu_data.py   Builds database and JavaScript menu data from CSV
│   └── seed.py              Seeds users, menu, coupons, team, and content
├── tests/                   pytest unit and integration tests
├── instance/
│   └── local.db             Local SQLite database
├── Main_menu.csv            Single source for generated menu content
├── config.py                Environment-based application configuration
├── wsgi.py                  WSGI entry point
├── requirements.txt         Runtime dependencies
├── requirements-dev.txt     Development dependency
├── docker-compose.yml       PostgreSQL development service
├── vercel.json              Vercel runtime and asset configuration
└── .python-version          Python 3.12
```

## 4. Application Architecture

The project uses the Flask application-factory pattern through `create_app()`. The factory:

- Loads configuration from `config.py`
- Initializes SQLAlchemy, Flask-Login, Flask-Limiter, and CSRFProtect
- Configures CORS
- Registers `main`, `api`, and `admin` blueprints
- Registers static-file serving and cache fingerprinting
- Configures security, CSP, origin, session, cache, audit, and performance hooks
- Defines application error handlers
- Provides a `db-upgrade` CLI command

The application follows a small monolith architecture:

1. Jinja templates render public and admin pages.
2. JSON API endpoints implement client operations.
3. SQLAlchemy models provide persistence.
4. Browser JavaScript calls APIs and manages user interactions.
5. Custom migration code upgrades existing databases.
6. CSV and generated modules supply menu data.

## 5. Backend Stack

### Core framework

- Flask application factory
- Flask Blueprints
- Jinja2 server-side rendering
- Flask request context and application context
- WSGI deployment through `wsgi.py`

### Database

- SQLAlchemy ORM through Flask-SQLAlchemy
- SQLite local URI: `sqlite:///instance/local.db`
- PostgreSQL in Docker and Vercel
- `psycopg` PostgreSQL dialect
- SQLAlchemy `NullPool` and pre-ping for serverless PostgreSQL
- Explicit database indexes
- Database row locking with `FOR UPDATE`
- Atomic order and inventory operations
- JSON columns for archived and custom-cake data

### Authentication and authorization

- Flask-Login session authentication
- Werkzeug password hashing
- Customer passwords
- Admin passwords
- Optional TOTP authentication
- Login failure limits and temporary account locking
- Session invalidation and idle-timeout enforcement
- Super-admin and menu-admin roles
- Delivery-person session authentication
- Decorators for menu-admin and super-admin access

### APIs and integrations

- JSON REST-style Flask endpoints
- Fetch-based browser API calls
- Razorpay order creation, payment capture, and signature verification
- Google Maps links for delivery directions
- WhatsApp links for contact and customer interaction
- Facebook and Instagram links for business information
- RSS-like structured business data is not used

## 6. Route Surface

### Public page routes

- `/` - animated loader
- `/home` - landing page and featured menu items
- `/menu`
- `/customized-cake`
- `/about`
- `/privacy`
- `/refund-policy`
- `/terms`
- `/cookies`
- `/cart`
- `/login`
- `/signup`
- `/account`
- `/delivery`
- `/track/<order_number>`
- `/delivery/order/<int:order_id>`
- `/robots.txt`
- `/sitemap.xml`

### Admin routes

- `/admin/login`
- `/admin/logout`
- `/admin/logout-everywhere`
- `/admin/`

The API blueprint is mounted under `/api` and contains customer authentication and accounts, checkout and coupon handling, order tracking, menu management, admin analytics and exports, team management, content management, delivery, and deleted-record management.

Representative API areas include:

- `/api/auth/*`
- `/api/customer/*`
- `/api/menu`
- `/api/coupon/apply`
- `/api/checkout`
- `/api/orders/track/<order_number>`
- `/api/admin/*`
- `/api/delivery/*`
- `/api/team`

## 7. Data Models

The SQLAlchemy models are in `app/models.py`.

| Model | Purpose |
|---|---|
| `AdminUser` | Admin and menu-admin accounts, roles, password hashes, login locks, session versions |
| `Category` | Menu categories and display order |
| `MenuItem` | Menu name, description, price, image, stock, availability, specials |
| `TeamMember` | Public team members and display order |
| `Coupon` | Percent or flat coupons, expiry and usage limits |
| `Customer` | Customer identity, password, OTP state, and order history |
| `AuditLog` | Administrative API/page activity |
| `DeletedRecord` | JSON snapshots of deleted records |
| `CustomerAddress` | Saved customer delivery addresses |
| `DeliveryPerson` | Delivery staff accounts and assignments |
| `Order` | Orders, status, channel, payment, totals, delivery, and custom-cake details |
| `DashboardExportLog` | Admin dashboard export tracking |
| `OrderItem` | Menu-item snapshots in an order |
| `SiteContent` | Editable key/value public-site content |

Order statuses are:

`pending`, `accepted`, `preparing`, `ready`, `delivered`, `rejected`

Order channels are:

`whatsapp`, `online`, `cod`

## 8. Business and Data Methods

### Menu and cart

- Menu categories and item variants are generated from `Main_menu.csv`
- Pizza sizes and variants are converted into separate priced database rows
- Extra-cheese and Schezwan choices are modeled as priced variants
- Browser JavaScript groups variants into one customizable menu card
- Cart state is stored in `localStorage`
- Checkout never trusts browser prices and reloads authoritative values from `MenuItem`
- Finite stock is decremented atomically
- Orders reject invalid quantities and unavailable items

### Checkout

- Coupon percentage discounts use `Decimal` with half-up rounding
- Flat discounts are capped at the subtotal
- The configured free-delivery threshold is ₹499
- The configured delivery fee is ₹40
- The tax rate is 5%
- Checkout uses idempotency keys
- Active customer orders prevent duplicate active orders
- Custom-cake requests support COD or online payment
- Custom-cake reference images are validated by type and size

### Payment

- Razorpay orders are created only after admin acceptance
- Razorpay payment signatures are verified using HMAC-SHA256
- Gateway payment state is retrieved before marking an order paid
- Authorized payments are captured before fulfillment
- Online payments change the order to preparing after successful verification

### Customer accounts

- Password signup and login
- Session restoration
- Address create, update, delete, and default selection
- Customer order history with pagination
- Account deletion and order anonymization
- Legacy OTP fields and password migration support

### Delivery

- Delivery staff login
- Staff or super-admin order access
- Order assignment
- COD delivery confirmation
- Ready-order fulfillment checks
- Google Maps delivery directions

### Administration

- Dashboard statistics
- Bounded and paginated order/menu/customer views
- Order status changes
- Dashboard export
- Dashboard reset
- Menu CRUD and CSV import
- Stock and availability controls
- Special-featured-item controls
- Coupon CRUD
- Team-member CRUD
- Delivery-person CRUD
- Editable public site content
- Soft-delete snapshots and archived-record management

## 9. Frontend Stack and Structure

The frontend uses:

- Semantic HTML5
- Jinja2 template inheritance
- Modern vanilla JavaScript
- Fetch API
- `localStorage`
- `sessionStorage` through browser session cookies
- DOM event delegation
- Responsive CSS
- Razorpay Checkout JavaScript
- Google Maps links

There is no React, Vue, Angular, TypeScript, Bootstrap, Tailwind, or compiled asset pipeline.

### Main templates

- `base.html` - shared document structure and global scripts
- `landing.html` - homepage
- `menu.html` - menu and customisation sheet
- `cart.html` - cart and checkout
- `customized_cake.html` - custom-cake request flow
- `delivery.html`
- `delivery_order.html`
- `details.html`
- `track.html`
- `login.html`
- `signup.html`
- `account.html`
- `policy.html`

### JavaScript modules

- `menu.js` - menu grouping, search, variants, cart
- `menu-variants.js` - generated size/add-on metadata
- `cart.js` - coupon and checkout flow
- `cart-widget.js` - cart widget behavior
- `customer.js` - login, signup, addresses, account, order history
- `customized-cake.js` - cake request flow
- `track.js` - order tracking and Razorpay checkout
- `delivery.js` - delivery staff interface
- `delivery-order.js` - individual delivery order
- `admin.js` - administrator dashboard
- `cookies.js` - cookie notice
- `floating-widgets.js` - floating navigation elements
- `transitions.js` - page transitions
- `details.js` - public team content

## 10. Security Features

The application implements several security controls:

- CSRF protection for normal Flask forms and mutation routes
- API CSRF exemption explicitly for JSON APIs
- Origin and referer validation for state-changing API requests
- CORS restricted to the configured frontend origin
- Password hashing with Werkzeug
- TOTP second-factor support
- Rate limiting
- Redis-backed production rate limits
- Temporary admin account locking
- Idle admin session timeout
- Secure and SameSite production cookies
- Safe relative redirects
- CSP nonces and a Content Security Policy
- Security response headers:
  - `X-Content-Type-Options`
  - `X-Frame-Options`
  - `Referrer-Policy`
  - `Strict-Transport-Security`
  - `Permissions-Policy`
  - `Cross-Origin-Opener-Policy`
  - `Cross-Origin-Resource-Policy`
- CSP report endpoint
- Security.txt endpoint
- Image MIME and content validation
- Razorpay HMAC signature verification
- Server-side price and stock validation
- Idempotency keys for order creation
- Audit logging for authenticated admin actions

## 11. Configuration

Environment variables used by the application include:

- `DATABASE_URL`
- `REDIS_URL`
- `SECRET_KEY`
- `FLASK_ENV`
- `VERCEL`
- `FRONTEND_ORIGIN`
- `PUBLIC_SITE_URL`
- `PERF_LOG`
- `PERF_SLOW_QUERY_MS`
- `ADMIN_USERNAME`
- `ADMIN_PASSWORD`
- `SUBADMIN_USERNAME`
- `SUBADMIN_PASSWORD`
- `ADMIN_RESET_KEY`
- `ADMIN_TOTP_SECRET`
- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `POSTGRES_USER`
- `POSTGRES_PASSWORD`
- `POSTGRES_DB`
- `POSTGRES_PORT`

Business defaults:

- Free delivery threshold: ₹499
- Delivery fee: ₹40
- Tax: 5%
- Permanent session lifetime: 2 hours
- Admin idle timeout: 2 hours
- Admin login failure limit: 20 in normal configuration
- Test configuration: 5 login failures

Local configuration falls back to SQLite and in-memory rate limiting. Vercel requires external PostgreSQL and Redis.

## 12. Database Migration Strategy

`migrations/runner.py` uses a custom versioned migration registry and a `schema_migrations` table. It supports:

1. Base schema creation
2. Authentication, checkout, and inventory columns
3. Razorpay payment columns
4. Custom-cake order columns
5. Customer password column
6. Dashboard export tracking
7. Performance indexes

The migration runner is idempotent and upgrades legacy database tables. It does not need to run during application factory creation.

Database migration command:

```powershell
flask --app wsgi db-upgrade
```

## 13. Menu Build Pipeline

`Main_menu.csv` is the source for generated menu data.

`python scripts/build_menu_data.py`:

1. Reads and cleans the CSV
2. Maps source category names to display categories
3. Collects size options from the CSV size columns
4. Collects add-ons from the CSV rows
5. Writes `app/menu_data.py`

The generated Python data feeds database seeding. Browser menu customisation loads `app/static/js/menu-variants.js`. The CSV should be changed instead of manually editing generated menu data.

## 14. Deployment

### Local Flask

```powershell
python wsgi.py
```

The entry point starts Flask on `127.0.0.1:5000`.

### Seed data

```powershell
python scripts/seed.py
```

Seeding requires `ADMIN_PASSWORD`.

### Docker PostgreSQL

`docker-compose.yml` starts PostgreSQL 16 Alpine with:

- Loopback-only host binding
- Environment-based credentials
- Persistent Docker volume `suren_pg_data`
- Default host port 5432

### Vercel

`vercel.json` defines:

- Mumbai region `bom1`
- 1024 MB serverless function memory
- 30-second maximum duration
- `wsgi.py` as the serverless function
- One-year immutable cache headers for static assets
- Exclusion of tests, scripts, instance data, Docker files, and virtual environments

Vercel requires:

- PostgreSQL `DATABASE_URL`
- Redis `REDIS_URL`
- A sufficiently strong `SECRET_KEY`
- A valid public site URL

## 15. Testing

The test stack is pytest.

The project currently contains 7 test modules and 51 test functions.

Test areas include:

- Customer login and logout session behavior
- Deployment and Vercel configuration
- Database migrations and legacy schema upgrades
- Performance, query counts, pagination, and cache invalidation
- Customer data retention and account deletion
- Security, origin validation, CSP, session, and login controls
- Admin permissions and audit behavior
- Checkout, coupons, tax, inventory, and idempotency
- Razorpay payment verification
- Custom-cake quotes and reference-image validation
- Delivery workflows and COD confirmation
- Team, SEO, sitemap, robots, and canonical URL behavior

Test fixtures use in-memory SQLite and CSRF-disabled testing configuration.

## 16. Static Assets

CSS files:

- `account.css`
- `admin.css`
- `cart.css`
- `customized-cake.css`
- `delivery.css`
- `details.css`
- `landing.css`
- `loader.css`
- `main.css`
- `menu.css`
- `track.css`

The static image directory contains the custom-cake hero WebP image. Menu/admin uploads are stored as validated base64 data URIs in database fields rather than uploaded as separate files.

Static assets receive fingerprint query parameters in public templates and immutable cache headers.

## 17. Observed Repository Notes

- `.venv/` is present locally but ignored by Git configuration.
- `instance/` and `*.db` are ignored.
- `.env` is ignored.
- `.pytest_cache`, `__pycache__`, and virtual environments are excluded from deployment or source-control artifacts.
- A deployment test references `.env.example`, but no `.env.example` file was present in the inspected workspace.
- The project has no JavaScript package manifest or package-lock file.
- `gunicorn` and `Procfile` are intentionally absent according to deployment tests.
