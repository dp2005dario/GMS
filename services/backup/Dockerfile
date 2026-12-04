FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /gms-backup ./cmd/backup

# Base: la imagen oficial de PostgreSQL 17, por sus pg_dump / pg_restore / psql de la MISMA versión
# que el servidor (pg_dump se niega a volcar un servidor más nuevo que él).
FROM postgres:17-alpine
COPY --from=build /gms-backup /usr/local/bin/gms-backup
RUN mkdir -p /estado && chown postgres:postgres /estado
ENV BACKUP_STATE_DIR=/estado
USER postgres
ENTRYPOINT ["/usr/local/bin/gms-backup"]
CMD ["serve"]
