FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /gms-ingest ./cmd/ingest

# Imagen final mínima: solo el binario, sin shell, como usuario sin privilegios
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /gms-ingest /gms-ingest
EXPOSE 8081
USER nonroot
ENTRYPOINT ["/gms-ingest"]
