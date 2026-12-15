.PHONY: dev test lint typecheck build install e2e

dev:
	cd backend && uvicorn app.main:app --reload --port 8000 & cd frontend && npm run dev

test:
	cd backend && pytest tests/ -v
	cd frontend && npm test

e2e:
	cd frontend && npm run test:e2e

lint:
	cd backend && ruff check app/ tests/
	cd frontend && npm run lint

typecheck:
	cd backend && mypy app/
	cd frontend && npm run typecheck

build:
	cd frontend && npm run build

install:
	cd backend && pip install -e ".[dev]"
	cd frontend && npm install
