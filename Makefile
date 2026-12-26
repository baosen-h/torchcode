.PHONY: dev-api dev-web build lint test check docker-up docker-down

dev-api:
	python -m uvicorn api.main:app --host 127.0.0.1 --port 8000 --reload

dev-web:
	cd web && npm run dev

build:
	npm --prefix web run build

lint:
	npm --prefix web run lint

test:
	python -m unittest discover -s api/tests

check: lint test
	python scripts/check_architecture.py --base HEAD~1 --head HEAD

docker-up:
	docker compose up -d --build
	@echo "TorchCode is running at http://localhost:3000"

docker-down:
	docker compose down
