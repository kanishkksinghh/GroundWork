.PHONY: dev test lint typecheck build install

dev:
	cd backend && uvicorn app.main:app --reload --port 8000 & cd frontend && npm run dev

test:
	cd backend && pytest tests/ -v

lint:
	cd backend && ruff check app/ tests/

typecheck:
	cd backend && mypy app/

build:
	cd frontend && npm run build

install:
	cd backend && pip install -e ".[dev]"
	cd frontend && npm install
