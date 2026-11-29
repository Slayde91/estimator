"""Read frozen commercial PDFs for one document on its selected project branch."""
from .catalog import ValidationError
from .commercial_documents import _identity


def revisions(service, projects, query):
    selectors = {name: values[0] for name, values in query.items()}
    identity = _identity(selectors.pop('document', None))
    pdf_id = _identity(selectors.pop('pdf')) if 'pdf' in selectors else None
    archive = projects.documentation if projects else None
    with service._connect() as db:
        db.execute('BEGIN')
        if set(selectors) == {'workspace'}:
            workspace = selectors['workspace']
            project = service._workspace(db, workspace)
            document = service._record(db, workspace, identity)
            rows, folder = archive.document_history(workspace, 'commercial.' + document['kind'], identity) if archive else ([], None)
            return _result(db, service, project, document, archive, rows, folder, pdf_id)
        if not projects or set(selectors) != {'file', 'revision'}:
            raise ValidationError('Choose the current project document workspace.')
        file_id, version = selectors['file'], selectors['revision']
        ignored = projects._commercial_sources.ignored_owners()
        if file_id.startswith('local-'):
            source = {'file_id': file_id, 'revision': version}
            owner, document = service.unfiled.read_document(db, source, identity, ignored)
            return _result(db, service, owner['project_id'], document, archive, [], None, pdf_id)
        with projects.commercial_file(file_id, version) as (path, snapshot, _, _):
            commercial = snapshot.get('commercial_documents') or {}
            project = commercial.get('project_id')
            document = next((row for row in commercial.get('documents', []) if row['id'] == identity), None)
            if not document or project in ignored or project != (snapshot.get('certifications') or {}).get('project_id'):
                raise ValidationError('This commercial document is unavailable in the current project.')
            rows, folder = archive.saved_document_history(snapshot.get('documentation'), project, path,
                                                           'commercial.' + document['kind'], identity) if archive else ([], None)
            return _result(db, service, project, document, archive, rows, folder, pdf_id)


def _result(db, service, project, document, archive, rows, folder, pdf_id):
    # Modern downloads also have an issue receipt. Keep one link, preferring
    # the portable archive and its filename. Older receipts may exist only here.
    archived_requests = {row['request_id'] for row in rows}
    items = []
    for row in rows:
        if pdf_id == row['id']:
            return row['filename'], archive.read_blob(folder, row)
        items.append((row['created_at'], row['id'], row['filename']))
    for event in service._document_lineage(db, project, document):
        if event['action'] != 'issue':
            continue
        row = db.execute('''SELECT id,request_id,filename FROM commercial_issued
            WHERE project_id=? AND document_id=? AND document=?''',
            (project, document['id'], event['after_data'])).fetchone()
        if row is None or row['request_id'] in archived_requests:
            continue
        if pdf_id == row['id']:
            payload = db.execute('SELECT pdf FROM commercial_issued WHERE id=?', (pdf_id,)).fetchone()[0]
            return row['filename'], bytes(payload)
        items.append((event['created_at'], row['id'], row['filename']))
    if pdf_id:
        raise ValidationError('This PDF is unavailable in the current project.')
    return {'items': [{'id': identity, 'filename': filename} for _, identity, filename in sorted(items, reverse=True)]}
