"""Almacenamiento de objetos compatible con S3 (RustFS en local).

Los archivos grandes (builds, assets, replays) nunca pasan por la API: la API firma una URL
temporal y el cliente sube o descarga directamente contra el almacenamiento.
"""

from collections.abc import Iterator
from functools import lru_cache
from typing import Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.config import settings


class Storage(Protocol):
    def ensure_bucket(self) -> None: ...
    def presign_put(self, key: str, expires_in: int) -> str: ...
    def presign_get(self, key: str, expires_in: int, filename: str) -> str: ...
    def object_size(self, key: str) -> int | None: ...
    def put_object(self, key: str, content: bytes, content_type: str = ...) -> None: ...
    def get_object(self, key: str) -> bytes | None: ...
    def stream_object(self, key: str) -> Iterator[bytes] | None: ...
    def delete_prefix(self, prefix: str) -> int: ...
    def delete_objects(self, keys: list[str]) -> int: ...
    def sizes(self, prefix: str) -> Iterator[tuple[str, int]]: ...


class S3Storage:
    def __init__(self) -> None:
        config = Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            retries={"max_attempts": 2},
            connect_timeout=3,
            read_timeout=10,
        )
        common = {
            "aws_access_key_id": settings.storage_access_key,
            "aws_secret_access_key": settings.storage_secret_key,
            "region_name": "us-east-1",
            "config": config,
        }
        # Dos clientes: uno habla por la red interna de Docker; el otro firma URLs con la
        # dirección que ve quien sube o descarga (firmar no necesita conexión).
        self.internal = boto3.client("s3", endpoint_url=settings.storage_url, **common)
        self.public = boto3.client("s3", endpoint_url=settings.storage_public_url, **common)
        self.bucket = settings.storage_bucket

    def ensure_bucket(self) -> None:
        try:
            self.internal.head_bucket(Bucket=self.bucket)
        except ClientError:
            self.internal.create_bucket(Bucket=self.bucket)

    def presign_put(self, key: str, expires_in: int) -> str:
        return self.public.generate_presigned_url(
            "put_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=expires_in
        )

    def presign_get(self, key: str, expires_in: int, filename: str) -> str:
        return self.public.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self.bucket,
                "Key": key,
                "ResponseContentDisposition": f'attachment; filename="{filename}"',
            },
            ExpiresIn=expires_in,
        )

    def put_object(self, key: str, content: bytes, content_type: str = "application/octet-stream") -> None:
        self.internal.put_object(Bucket=self.bucket, Key=key, Body=content, ContentType=content_type)

    def get_object(self, key: str) -> bytes | None:
        try:
            return self.internal.get_object(Bucket=self.bucket, Key=key)["Body"].read()
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise

    def stream_object(self, key: str, chunk_size: int = 1024 * 1024) -> Iterator[bytes] | None:
        """El objeto a trozos (para enviar modelos de decenas de MB sin cargarlos enteros en memoria)."""
        try:
            body = self.internal.get_object(Bucket=self.bucket, Key=key)["Body"]
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        return body.iter_chunks(chunk_size)

    def delete_prefix(self, prefix: str) -> int:
        """Borra todo lo que cuelga de un prefijo (p. ej. los archivos del estudio de demo al restablecerlo)."""
        deleted = 0
        paginator = self.internal.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix):
            keys = [{"Key": item["Key"]} for item in page.get("Contents", [])]
            if keys:
                self.internal.delete_objects(Bucket=self.bucket, Delete={"Objects": keys, "Quiet": True})
                deleted += len(keys)
        return deleted

    def delete_objects(self, keys: list[str]) -> int:
        """Borra estas claves exactas (las builds que libera una regla de conservación)."""
        for start in range(0, len(keys), 1000):
            chunk = [{"Key": k} for k in keys[start : start + 1000]]
            self.internal.delete_objects(Bucket=self.bucket, Delete={"Objects": chunk, "Quiet": True})
        return len(keys)

    def sizes(self, prefix: str) -> Iterator[tuple[str, int]]:
        """Clave y tamaño de cada objeto bajo el prefijo (para «Almacenamiento» en Equipo)."""
        paginator = self.internal.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix):
            for item in page.get("Contents", []):
                yield item["Key"], item["Size"]

    def object_size(self, key: str) -> int | None:
        try:
            return self.internal.head_object(Bucket=self.bucket, Key=key)["ContentLength"]
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise


@lru_cache
def _default_storage() -> S3Storage:
    return S3Storage()


def get_storage() -> Storage:
    return _default_storage()
