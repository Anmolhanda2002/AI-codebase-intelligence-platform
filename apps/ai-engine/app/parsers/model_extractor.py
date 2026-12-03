"""Layer 4: database intelligence — Mongoose, SQL DDL, Prisma, SQLAlchemy/Django models and usages."""
from __future__ import annotations

import re

from ..schemas import ModelDef, ModelField, ModelUsage
from .api_extractor import _match_paren, _split_args

SCHEMA_DECL = re.compile(r"(?:const|let|var|export\s+const)\s+(\w+)\s*=\s*new\s+(?:mongoose\.)?Schema\s*(?:<[^>]*>)?\s*\(")
INLINE_SCHEMA = re.compile(r"new\s+(?:mongoose\.)?Schema\s*(?:<[^>]*>)?\s*\(")
MODEL_CALL = re.compile(r"\b(?:mongoose\.)?model\s*(?:<[^>]*>)?\s*\(\s*['\"](\w+)['\"]\s*,\s*([\w.]+|new\s)(?:\s*,\s*['\"](\w+)['\"])?")
SCHEMA_INDEX = re.compile(r"(\w+)\.index\s*\(\s*\{([^}]*)\}")

MONGO_OPS = ("find|findOne|findById|findByIdAndUpdate|findByIdAndDelete|findOneAndUpdate|findOneAndDelete|"
             "create|insertMany|updateOne|updateMany|deleteOne|deleteMany|replaceOne|aggregate|countDocuments|"
             "estimatedDocumentCount|exists|distinct|bulkWrite|populate|where|save")
USAGE = re.compile(rf"\b([A-Z]\w*)\.({MONGO_OPS}|query|filter_by|filter|get|objects|select|insert|update|delete|findMany|findUnique|findFirst|upsert)\b\s*\(?")
NEW_MODEL = re.compile(r"\bnew\s+([A-Z]\w*)\s*\(")
PRISMA_USAGE = re.compile(r"\bprisma\.(\w+)\.(\w+)\s*\(")
QUERY_FIELDS = re.compile(r"\{\s*([^{}]{0,300})\}")


def _pluralise(name: str) -> str:
    low = name.lower()
    if low.endswith("y") and low[-2:-1] not in "aeiou":
        return low[:-1] + "ies"
    return low if low.endswith("s") else low + "s"


def _parse_mongoose_fields(obj: str) -> list[ModelField]:
    body = obj.strip()
    if body.startswith("{"):
        body = body[1:-1] if body.endswith("}") else body[1:]
    fields: list[ModelField] = []
    for entry in _split_args(body):
        if ":" not in entry:
            continue
        key, value = entry.split(":", 1)
        key = key.strip().strip("'\"")
        if not re.match(r"^[A-Za-z_$][\w$]*$", key):
            continue
        v = value.strip()
        is_array = v.startswith("[")
        tm = re.search(r"\btype\s*:\s*([\w.]+(?:\.\w+)*|\[[^\]]*\])", v)
        if tm:
            typ = tm.group(1)
        else:
            bare = re.match(r"^\[?\s*([\w.]+)", v)
            typ = bare.group(1) if bare else "Mixed"
            if v.lstrip("[").lstrip().startswith("{") and not tm:
                typ = "Object"
        typ = typ.replace("mongoose.", "").replace("Schema.Types.", "").replace("Types.", "")
        enum_m = re.search(r"\benum\s*:\s*\[([^\]]*)\]", v)
        ref_m = re.search(r"\bref\s*:\s*['\"](\w+)['\"]", v)
        def_m = re.search(r"\bdefault\s*:\s*([^,}\n]+)", v)
        fields.append(ModelField(
            name=key, type=f"[{typ}]" if is_array else typ,
            required=bool(re.search(r"\brequired\s*:\s*(true|\[)", v)),
            unique=bool(re.search(r"\bunique\s*:\s*true", v)),
            index=bool(re.search(r"\bindex\s*:\s*true", v)),
            enum=re.findall(r"['\"]([^'\"]+)['\"]", enum_m.group(1)) if enum_m else [],
            ref=ref_m.group(1) if ref_m else None,
            default=def_m.group(1).strip()[:80] if def_m else None,
        ))
    return fields


def _mongoose(src: str) -> list[ModelDef]:
    schemas: dict[str, tuple[int, int, list[ModelField]]] = {}
    for m in SCHEMA_DECL.finditer(src):
        open_idx = src.find("(", m.end() - 1)
        close = _match_paren(src, open_idx, 60_000)
        args = _split_args(src[open_idx + 1 : close])
        fields = _parse_mongoose_fields(args[0]) if args else []
        schemas[m.group(1)] = (src.count("\n", 0, m.start()) + 1, src.count("\n", 0, close) + 1, fields)
    indexes: dict[str, list[str]] = {}
    for m in SCHEMA_INDEX.finditer(src):
        indexes.setdefault(m.group(1), []).append(m.group(2).strip())
    models: list[ModelDef] = []
    used_schemas: set[str] = set()
    for m in MODEL_CALL.finditer(src):
        name, schema_var, coll = m.group(1), m.group(2), m.group(3)
        line = src.count("\n", 0, m.start()) + 1
        if schema_var in schemas:
            start, end, fields = schemas[schema_var]
            used_schemas.add(schema_var)
        else:
            inline = INLINE_SCHEMA.search(src, m.start())
            fields, start, end = [], line, line
            if inline and inline.start() - m.end() < 20:
                o = src.find("(", inline.end() - 1)
                c = _match_paren(src, o, 60_000)
                args = _split_args(src[o + 1 : c])
                fields = _parse_mongoose_fields(args[0]) if args else []
                end = src.count("\n", 0, c) + 1
        models.append(ModelDef(name=name, kind="mongoose", collection=coll or _pluralise(name), line=start,
                               endLine=max(end, line), fields=fields, indexes=indexes.get(schema_var, [])))
    for var, (start, end, fields) in schemas.items():
        if var not in used_schemas and fields:
            name = re.sub(r"Schema$", "", var)
            name = name[:1].upper() + name[1:]
            models.append(ModelDef(name=name, kind="mongoose-schema", collection=_pluralise(name), line=start,
                                   endLine=end, fields=fields, indexes=indexes.get(var, [])))
    return models


def _sql(src: str) -> list[ModelDef]:
    out: list[ModelDef] = []
    for m in re.finditer(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`\"\[]?(\w+)[`\"\]]?\s*\(", src, re.I):
        o = src.find("(", m.end() - 1)
        c = _match_paren(src, o, 60_000)
        fields = []
        for col in _split_args(src[o + 1 : c]):
            parts = col.split()
            if len(parts) < 2 or parts[0].upper() in ("PRIMARY", "FOREIGN", "UNIQUE", "CONSTRAINT", "INDEX", "KEY", "CHECK"):
                continue
            ref = re.search(r"REFERENCES\s+[`\"]?(\w+)", col, re.I)
            fields.append(ModelField(
                name=parts[0].strip('`"[]'), type=parts[1], required=bool(re.search(r"NOT\s+NULL|PRIMARY\s+KEY", col, re.I)),
                unique=bool(re.search(r"UNIQUE|PRIMARY\s+KEY", col, re.I)), index=bool(re.search(r"PRIMARY\s+KEY", col, re.I)),
                ref=ref.group(1) if ref else None,
            ))
        out.append(ModelDef(name=m.group(1), kind="sql", collection=m.group(1), line=src.count("\n", 0, m.start()) + 1,
                            endLine=src.count("\n", 0, c) + 1, fields=fields))
    return out


def _prisma(src: str) -> list[ModelDef]:
    out: list[ModelDef] = []
    for m in re.finditer(r"^model\s+(\w+)\s*\{", src, re.M):
        o = src.find("{", m.start())
        c = _match_paren(src, o, 60_000)
        fields = []
        for line in src[o + 1 : c].split("\n"):
            parts = line.strip().split()
            if len(parts) >= 2 and not parts[0].startswith(("@@", "//")):
                rel = re.search(r"@relation\(.*?references:\s*\[(\w+)\]", line)
                fields.append(ModelField(
                    name=parts[0], type=parts[1], required=not parts[1].endswith("?"),
                    unique="@unique" in line or "@id" in line, index="@id" in line,
                    ref=parts[1].rstrip("[]?") if (rel or parts[1].rstrip("[]?")[:1].isupper() and parts[1].rstrip("[]?") not in
                                                   ("String", "Int", "Boolean", "DateTime", "Float", "Json", "BigInt", "Decimal", "Bytes")) else None,
                    default=(re.search(r"@default\(([^)]*)\)", line).group(1) if "@default(" in line else None),
                ))
        out.append(ModelDef(name=m.group(1), kind="prisma", collection=m.group(1), line=src.count("\n", 0, m.start()) + 1,
                            endLine=src.count("\n", 0, c) + 1, fields=fields,
                            indexes=re.findall(r"@@index\(\[([^\]]+)\]", src[o:c])))
    return out


def _python_orm(src: str) -> list[ModelDef]:
    out: list[ModelDef] = []
    lines = src.split("\n")
    for i, line in enumerate(lines):
        m = re.match(r"class\s+(\w+)\s*\(([^)]*(?:Base|Model|db\.Model|models\.Model|SQLModel|Document)[^)]*)\)\s*:", line)
        if not m:
            continue
        name = m.group(1)
        fields, table, end = [], "", i + 1
        for j in range(i + 1, len(lines)):
            l = lines[j]
            if l.strip() and not l.startswith((" ", "\t")):
                break
            end = j + 1
            tm = re.search(r"__tablename__\s*=\s*['\"](\w+)", l)
            if tm:
                table = tm.group(1)
            fm = re.match(r"\s+(\w+)\s*(?::\s*[^=]+)?=\s*(?:db\.|models\.|sa\.)?(Column|mapped_column|Field|\w+Field|ForeignKey|relationship)\s*\((.*)", l)
            if fm:
                args = fm.group(3)
                typ = re.match(r"\s*(?:db\.|sa\.)?(\w+)", args)
                ref = re.search(r"ForeignKey\(\s*['\"]?(\w+)", l) or re.search(r"(?:ForeignKey|OneToOneField|ManyToManyField)\(\s*['\"]?(\w+)", l)
                fields.append(ModelField(
                    name=fm.group(1), type=fm.group(2) if fm.group(2).endswith("Field") else (typ.group(1) if typ else ""),
                    required="nullable=False" in l or "primary_key=True" in l or ("null=True" not in l and fm.group(2).endswith("Field")),
                    unique="unique=True" in l or "primary_key=True" in l, index="index=True" in l or "db_index=True" in l,
                    ref=ref.group(1) if ref else None,
                ))
        if fields or table:
            out.append(ModelDef(name=name, kind="orm", collection=table or _pluralise(name), line=i + 1, endLine=end, fields=fields))
    return out


def extract_models(path: str, src: str, language: str) -> list[ModelDef]:
    if language in ("javascript", "typescript", "tsx") and "Schema" in src:
        return _mongoose(src)
    if language == "sql" or (language in ("javascript", "typescript") and "CREATE TABLE" in src.upper()):
        return _sql(src)
    if language == "prisma":
        return _prisma(src)
    if language == "python":
        return _python_orm(src)
    return []


def extract_model_usages(src: str, language: str) -> list[ModelUsage]:
    """Candidate usages; the graph builder keeps only names matching known models."""
    out: list[ModelUsage] = []
    if language not in ("javascript", "typescript", "tsx", "python"):
        return out
    for m in USAGE.finditer(src):
        after = src[m.end() : m.end() + 400]
        fields: list[str] = []
        if m.group(2) in ("find", "findOne", "countDocuments", "exists", "updateOne", "updateMany", "deleteOne",
                          "deleteMany", "findOneAndUpdate", "findOneAndDelete", "filter_by", "findMany", "findFirst"):
            qm = QUERY_FIELDS.match(after.lstrip("( "))
            if qm:
                fields = [f for f in re.findall(r"(?:^|,)\s*['\"]?([A-Za-z_][\w.]*)['\"]?\s*:", qm.group(1)) if not f.startswith("$")]
            if m.group(2) == "filter_by":
                fields = re.findall(r"(\w+)\s*=", after.split(")")[0])
        out.append(ModelUsage(model=m.group(1), operation=m.group(2), line=src.count("\n", 0, m.start()) + 1, queryFields=fields))
    for m in NEW_MODEL.finditer(src):
        out.append(ModelUsage(model=m.group(1), operation="new", line=src.count("\n", 0, m.start()) + 1))
    for m in PRISMA_USAGE.finditer(src):
        out.append(ModelUsage(model=m.group(1)[:1].upper() + m.group(1)[1:], operation=m.group(2),
                              line=src.count("\n", 0, m.start()) + 1))
    return out
