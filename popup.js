let isRunning = false;
let results = [];
let currentIndex = 0;
let templates = [];

async function searchTemplateInTab(tabId, templateName) {
    const frameSearch = async (name) => {
        const normalizeText = (value) => (value || '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
        const isVisible = (el) => !!(el && (el.offsetParent !== null || (el.getClientRects && el.getClientRects().length)));

        const selectors = [
            'input#sn_doc_template_table_header_search_control',
            'input.list_header_search',
            'input[id*="_table_header_search_control"]',
            '.list_header_search input',
            'input[type="search"]'
        ];

        let searchInput = null;
        for (const sel of selectors) {
            try {
                const candidate = document.querySelector(sel);
                if (candidate && isVisible(candidate)) {
                    searchInput = candidate;
                    break;
                }
            } catch (e) {
                // ignore invalid selectors
            }
        }

        if (!searchInput) {
            return { ok: false, skip: true, error: 'Could not find search input field', frameUrl: location.href };
        }

        const dispatchKey = (type, key) => {
            searchInput.dispatchEvent(new KeyboardEvent(type, {
                key,
                code: key === 'Enter' ? 'Enter' : undefined,
                keyCode: key === 'Enter' ? 13 : undefined,
                which: key === 'Enter' ? 13 : undefined,
                bubbles: true,
                cancelable: true
            }));
        };

        // Clear then set
        searchInput.focus();
        searchInput.value = '';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        searchInput.dispatchEvent(new Event('change', { bubbles: true }));

        await new Promise(r => setTimeout(r, 250));

        searchInput.focus();
        searchInput.value = name;
        searchInput.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        searchInput.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        dispatchKey('keydown', 'Enter');
        dispatchKey('keyup', 'Enter');

        // Wait for results to settle (either rows appear or "No records to display")
        const start = Date.now();
        const timeoutMs = 12000;
        while (Date.now() - start < timeoutMs) {
            const empty = Array.from(document.querySelectorAll('div, span'))
                .filter(isVisible)
                .some(el => normalizeText(el.textContent).toLowerCase().includes('no records to display'));

            if (empty) {
                return { ok: true, success: true, exists: false, link: 'N/A', frameUrl: location.href };
            }

            const rows = document.querySelectorAll('tr[id^="row_sn_doc_template_"], tbody.list2_body tr[id^="row_sn_doc_template_"]');
            if (rows && rows.length > 0) {
                // Prefer exact match when possible
                const wanted = normalizeText(name);
                let chosenRow = rows[0];
                for (const row of rows) {
                    const a = row.querySelector('td:first-child a, a.linked, td a');
                    if (!a) continue;
                    const full = normalizeText(a.getAttribute('title')) || normalizeText(a.getAttribute('aria-label')) || normalizeText(a.textContent);
                    if (full && full === wanted) {
                        chosenRow = row;
                        break;
                    }
                }

                const sysIdAttr = chosenRow.getAttribute('sys_id') || chosenRow.getAttribute('data-sys_id') || '';
                const idText = chosenRow.id || '';
                const match = idText.match(/^row_sn_doc_template_([0-9a-f]{32})/i);
                const sysId = sysIdAttr || (match ? match[1] : '');

                if (!sysId) {
                    return { ok: true, success: false, error: 'Found row but could not determine sys_id', frameUrl: location.href };
                }

                const link = `${location.origin}/nav_to.do?uri=sn_doc_template.do?sys_id=${sysId}`;
                return { ok: true, success: true, exists: true, link, frameUrl: location.href };
            }

            await new Promise(r => setTimeout(r, 250));
        }

        // Timed out: if no rows and no empty message, treat as not found
        return { ok: true, success: true, exists: false, link: 'N/A', frameUrl: location.href };
    };

    const execResults = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: frameSearch,
        args: [templateName]
    });

    const candidates = execResults
        .map(r => ({ frameId: r.frameId, ...(r.result || {}) }))
        .filter(r => r && r.ok);

    // Prefer a real success response (input found and processed)
    const success = candidates.find(r => r.success === true);
    if (success) return success;

    // If nothing succeeded, pick the most informative non-skip error
    const notSkipped = candidates.find(r => !r.skip);
    if (notSkipped) return notSkipped;

    return candidates[0] || { success: false, error: 'No frame could run the search' };
}

// Ensure content script is loaded
async function ensureContentScript(tabId) {
    try {
        // Try to ping the content script
        const response = await chrome.tabs.sendMessage(tabId, { action: 'ping' });
        if (response && response.status === 'ready') {
            return true;
        }
    } catch (error) {
        // Content script not loaded, inject it
        console.log('Content script not found, injecting...');
    }
    
    // Inject content script
    await chrome.scripting.executeScript({
        target: { tabId: tabId, allFrames: true },
        files: ['content.js']
    });
    
    // Wait a bit for it to initialize
    await new Promise(resolve => setTimeout(resolve, 500));
    
    // Verify it's ready
    try {
        const response = await chrome.tabs.sendMessage(tabId, { action: 'ping' });
        if (response && response.status === 'ready') {
            return true;
        }
    } catch (error) {
        throw new Error('Content script failed to initialize');
    }
    
    return true;
}

document.addEventListener('DOMContentLoaded', function() {
    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const exportBtn = document.getElementById('exportBtn');
    const templateList = document.getElementById('templateList');
    const delayInput = document.getElementById('delay');

    // Load saved data
    chrome.storage.local.get(['results', 'templates'], function(data) {
        if (data.results) {
            results = data.results;
            displayResults();
            exportBtn.disabled = false;
        }
    });

    startBtn.addEventListener('click', async function() {
        const templateText = templateList.value.trim();
        if (!templateText) {
            updateStatus('Please enter at least one template name', 'error');
            return;
        }

        // Parse templates
        templates = templateText.split('\n')
            .map(t => t.trim())
            .filter(t => t.length > 0);

        if (templates.length === 0) {
            updateStatus('No valid template names found', 'error');
            return;
        }

        // Check if we're on a ServiceNow page
        const tabs = await chrome.tabs.query({active: true, currentWindow: true});
        const tab = tabs[0];
        
        if (!tab.url || !tab.url.includes('service-now.com')) {
            updateStatus('Please navigate to your ServiceNow instance first', 'error');
            return;
        }

        // Ensure content script is injected
        updateStatus('Preparing extension...', 'info');
        try {
            await ensureContentScript(tab.id);
        } catch (error) {
            updateStatus('Failed to load extension on page. Try refreshing the ServiceNow page.', 'error');
            console.error('Content script injection failed:', error);
            return;
        }

        // Reset and start
        results = [];
        currentIndex = 0;
        isRunning = true;
        startBtn.disabled = true;
        stopBtn.disabled = false;
        exportBtn.disabled = true;
        
        document.getElementById('progressSection').style.display = 'block';
        updateStatus('Starting checks...', 'info');
        
        processNextTemplate(tab.id);
    });

    stopBtn.addEventListener('click', function() {
        isRunning = false;
        startBtn.disabled = false;
        stopBtn.disabled = true;
        updateStatus('Stopped by user', 'warning');
        if (results.length > 0) {
            exportBtn.disabled = false;
        }
    });

    exportBtn.addEventListener('click', function() {
        exportToExcel();
    });
});

async function processNextTemplate(tabId) {
    if (!isRunning || currentIndex >= templates.length) {
        // Finished
        isRunning = false;
        document.getElementById('startBtn').disabled = false;
        document.getElementById('stopBtn').disabled = true;
        document.getElementById('exportBtn').disabled = false;
        updateStatus(`Completed! Checked ${results.length} templates`, 'success');
        
        // Save results
        chrome.storage.local.set({results: results, templates: templates});
        return;
    }

    const template = templates[currentIndex];
    const delay = parseInt(document.getElementById('delay').value) || 2000;

    // Update progress
    updateProgress(currentIndex + 1, templates.length);
    updateStatus(`Checking: ${template}`, 'info');

    try {
        const response = await searchTemplateInTab(tabId, template);

        if (response && response.success) {
            results.push({
                name: template,
                exists: response.exists ? 'Yes' : 'No',
                link: response.link || 'N/A'
            });
        } else {
            results.push({
                name: template,
                exists: 'Error',
                link: response?.error || 'Failed to check'
            });
        }

        displayResults();
        currentIndex++;

        // Wait before next search
        setTimeout(() => processNextTemplate(tabId), delay);

    } catch (error) {
        console.error('Error processing template:', error);
        
        results.push({
            name: template,
            exists: 'Error',
            link: error.message || 'Connection error'
        });
        displayResults();
        currentIndex++;
        setTimeout(() => processNextTemplate(tabId), delay);
    }
}

function updateStatus(message, type = 'info') {
    const statusDiv = document.getElementById('status');
    statusDiv.textContent = message;
    statusDiv.className = `status ${type}`;
}

function updateProgress(current, total) {
    const progressFill = document.getElementById('progressFill');
    const progressText = document.getElementById('progressText');
    
    const percentage = (current / total) * 100;
    progressFill.style.width = percentage + '%';
    progressText.textContent = `${current} / ${total}`;
}

function displayResults() {
    const resultsDiv = document.getElementById('results');
    
    if (results.length === 0) {
        resultsDiv.innerHTML = '<p class="no-results">No results yet</p>';
        return;
    }

    let html = '<table class="results-table">';
    html += '<thead><tr><th>Template Name</th><th>Exists</th><th>Link</th></tr></thead>';
    html += '<tbody>';

    results.forEach(result => {
        const existsClass = result.exists === 'Yes' ? 'exists-yes' : 
                           result.exists === 'No' ? 'exists-no' : 'exists-error';
        
        let linkHtml = result.link !== 'N/A' && result.link.startsWith('http') 
            ? `<a href="${result.link}" target="_blank">Open</a>` 
            : result.link;

        html += `<tr>
            <td class="template-name">${escapeHtml(result.name)}</td>
            <td class="exists-status ${existsClass}">${result.exists}</td>
            <td class="link-cell">${linkHtml}</td>
        </tr>`;
    });

    html += '</tbody></table>';
    resultsDiv.innerHTML = html;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function exportToExcel() {
    if (results.length === 0) {
        updateStatus('No results to export', 'error');
        return;
    }

    // Create CSV content
    let csv = 'Template Name,Exists,Link\n';
    
    results.forEach(result => {
        const name = `"${result.name.replace(/"/g, '""')}"`;
        const exists = result.exists;
        const link = `"${result.link.replace(/"/g, '""')}"`;
        csv += `${name},${exists},${link}\n`;
    });

    // Create download link
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `servicenow_templates_${new Date().toISOString().slice(0,10)}.csv`);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    updateStatus('Results exported to CSV', 'success');
}
