FROM golang:1.24-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 GOOS=linux go build -o sidebyside .

FROM alpine:3.21
WORKDIR /app
RUN apk add --no-cache ca-certificates
COPY --from=builder /app/sidebyside /app/sidebyside
RUN mkdir -p /app/uploads /app/data/sessions
EXPOSE 8080
ENV PORT=8080
CMD ["/app/sidebyside"]
