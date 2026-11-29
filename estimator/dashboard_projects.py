"""Live dashboard rows for the linked-folder Projects register."""


def project_rows(projects):
    register = projects.project_register()
    if not register['folder']:
        return [], 'unavailable', 'Link your estimates folder to list its project files and use it as the default save location.'
    if register['scan_pending']:
        return [], 'updating', 'Updating source…'

    rows = [{
        'id': file['id'],
        'link': {'id': file['id'], 'revision': file['revision']},
        'name': file['title'] or file['name'],
        'project_no': file['project_no'],
        'client': file['client'],
        'site_address': file['site_address'],
        'status': file['project_status'],
        'updated_at': file['modified_at'],
    } for file in register['files']]
    if register['error_count']:
        return rows, 'partial', 'Some source records are unavailable.'
    return rows, 'ready', ''
