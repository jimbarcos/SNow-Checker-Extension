// Excel export utility using SheetJS (xlsx) library
// This file provides enhanced Excel export functionality

function exportToExcelWithFormatting(results) {
    if (!results || results.length === 0) {
        console.error('No results to export');
        return;
    }

    // For now, use CSV export (included in popup.js)
    // To use true Excel format, we would need to include the xlsx library
    // Users can open the CSV in Excel and it will format correctly
    
    // Alternative: Create HTML table that can be opened in Excel
    exportToHTMLTable(results);
}

function exportToHTMLTable(results) {
    let html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>ServiceNow Template Check Results</title>
    <style>
        body {
            font-family: Arial, sans-serif;
            padding: 20px;
        }
        h1 {
            color: #2c3e50;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 20px;
        }
        th {
            background-color: #34495e;
            color: white;
            padding: 12px;
            text-align: left;
            font-weight: bold;
        }
        td {
            padding: 10px;
            border: 1px solid #ddd;
        }
        tr:nth-child(even) {
            background-color: #f2f2f2;
        }
        tr:hover {
            background-color: #e8e8e8;
        }
        .exists-yes {
            color: #27ae60;
            font-weight: bold;
        }
        .exists-no {
            color: #e74c3c;
            font-weight: bold;
        }
        .exists-error {
            color: #f39c12;
            font-weight: bold;
        }
        a {
            color: #3498db;
            text-decoration: none;
        }
        a:hover {
            text-decoration: underline;
        }
    </style>
</head>
<body>
    <h1>ServiceNow Document Template Check Results</h1>
    <p>Generated: ${new Date().toLocaleString()}</p>
    <p>Total Templates Checked: ${results.length}</p>
    
    <table>
        <thead>
            <tr>
                <th>Template Name</th>
                <th>Exists</th>
                <th>Link</th>
            </tr>
        </thead>
        <tbody>
`;

    results.forEach(result => {
        const existsClass = result.exists === 'Yes' ? 'exists-yes' : 
                           result.exists === 'No' ? 'exists-no' : 'exists-error';
        
        let linkHtml = result.link !== 'N/A' && result.link.startsWith('http') 
            ? `<a href="${result.link}" target="_blank">${result.link}</a>` 
            : result.link;

        html += `
            <tr>
                <td>${escapeHtml(result.name)}</td>
                <td class="${existsClass}">${result.exists}</td>
                <td>${linkHtml}</td>
            </tr>
        `;
    });

    html += `
        </tbody>
    </table>
</body>
</html>
`;

    // Create and download the HTML file
    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `servicenow_templates_${new Date().toISOString().slice(0,10)}.html`);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Export for use in other scripts
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { exportToExcelWithFormatting, exportToHTMLTable };
}
