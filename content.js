// Content script that runs on ServiceNow pages
console.log('ServiceNow Document Checker extension loaded');

// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'ping') {
        // Respond to ping to confirm script is loaded
        sendResponse({ status: 'ready' });
        return true;
    }
    
    if (request.action === 'searchTemplate') {
        searchForTemplate(request.templateName)
            .then(result => sendResponse(result))
            .catch(error => sendResponse({
                success: false,
                error: error.message
            }));
        return true; // Keep message channel open for async response
    }
});

async function searchForTemplate(templateName) {
    try {
        console.log('Searching for template:', templateName);

        const safeQuerySelector = (selector) => {
            try {
                return document.querySelector(selector);
            } catch (e) {
                return null;
            }
        };

        const safeQuerySelectorAll = (selector) => {
            try {
                return document.querySelectorAll(selector);
            } catch (e) {
                return [];
            }
        };

        let searchInput = null;
        
        // Method 1: Look for ServiceNow's specific search input classes and IDs
        const directSelectors = [
            'input.list_header_search',
            'input[id*="header_search"]',
            'input#sn_doc_template_table_header_search_control',
            'input.form-control.list_header_search',
            '.list_header_search input',
            'input[type="search"].list_header_search'
        ];
        
        for (let selector of directSelectors) {
            searchInput = safeQuerySelector(selector);
            if (searchInput) {
                console.log('Found search input with selector:', selector);
                break;
            }
        }
        
        // Method 2: Look in the Name column header area
        if (!searchInput) {
            // ServiceNow often has a "Name" dropdown + a search input beside it in the list header.
            // Avoid non-standard selectors (e.g. :has-text) which throw DOMException.
            const headerBar = safeQuerySelector('.list_header, .list_header_search, header, .navbar');
            const candidates = headerBar
                ? headerBar.querySelectorAll('input[type="search"], input[type="text"]')
                : safeQuerySelectorAll('input[type="search"], input[type="text"]');

            for (let input of candidates) {
                if (input && input.offsetParent !== null) {
                    const placeholder = (input.getAttribute('placeholder') || '').toLowerCase();
                    const aria = (input.getAttribute('aria-label') || '').toLowerCase();
                    const id = (input.id || '').toLowerCase();
                    const cls = (input.className || '').toLowerCase();

                    // Prefer inputs that look like the list search
                    const looksLikeSearch =
                        placeholder.includes('search') ||
                        aria.includes('search') ||
                        id.includes('search') ||
                        cls.includes('search');

                    if (looksLikeSearch) {
                        searchInput = input;
                        console.log('Found visible search input in header area');
                        break;
                    }
                }
            }
        }
        
        // Method 3: Look for any search input in the visible header area
        if (!searchInput) {
            const allSearchInputs = safeQuerySelectorAll('input[type="search"], input.list_header_search');
            for (let input of allSearchInputs) {
                if (input.offsetParent !== null) {
                    searchInput = input;
                    console.log('Found visible search input');
                    break;
                }
            }
        }
        
        if (!searchInput) {
            console.error('Could not find search input field');
            console.log('Available inputs:', safeQuerySelectorAll('input[type="search"]'));
            return {
                success: false,
                error: 'Could not find Name search input field. Make sure you are on the Document Templates list view with the search bar visible.'
            };
        }

        console.log('Using search input:', searchInput);
        return await performSearch(searchInput, templateName);

    } catch (error) {
        console.error('Error in searchForTemplate:', error);
        return {
            success: false,
            error: error.message
        };
    }
}

function getCurrentTableState(listPrefix) {
    // Check for "No records"
    if (hasNoRecordsToDisplay(listPrefix)) {
        return { type: 'empty', id: null, count: 0 };
    }
    
    // Check for rows
    let rows = [];
    if (listPrefix) {
        rows = Array.from(document.querySelectorAll(`tr[id^="row_${listPrefix}"]`));
    } else {
        rows = Array.from(document.querySelectorAll('tbody.list2_body tr, tbody tr.list_row, tr.list_row'));
    }

    if (rows.length > 0) {
        const firstRow = rows[0];
        
        // unique ID: preferably sys_id
        let sysId = firstRow.getAttribute('sys_id') || firstRow.getAttribute('data-sys_id');
        
        // If no direct attribute, try to extract standard 32-char GUID from row ID
        if (!sysId && firstRow.id) {
            // Standard format: row_tableName_sysId
            const match = firstRow.id.match(/([0-9a-f]{32})$/i);
            if (match) {
                sysId = match[1];
            }
        }
        
        // Fallback to full ID or text if we really can't find a sys_id
        sysId = sysId || firstRow.id || firstRow.innerText.substring(0, 50);
        
        return { type: 'rows', id: sysId, count: rows.length };
    }

    return { type: 'unknown', id: null, count: 0 };
}

async function performSearch(searchInput, templateName) {
    try {
        console.log('Performing search for:', templateName);
        console.log('Search input element:', searchInput);
        
        const listPrefix = deriveListPrefixFromSearchInput(searchInput);
        const preSearchState = getCurrentTableState(listPrefix);
        console.log('Pre-search state:', preSearchState);

        // Mark existing rows as "stale" to detect if DOM updates
        markRowsAsStale(listPrefix);

        // Clear previous search first
        searchInput.focus();
        searchInput.value = '';
        
        // Trigger clear events
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        searchInput.dispatchEvent(new Event('change', { bubbles: true }));
        searchInput.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
        
        // Wait for clearing to take effect
        await sleep(1000);

        // Now enter the search term
        searchInput.focus();
        searchInput.value = templateName;
        
        console.log('Search value set to:', searchInput.value);
        
        // Trigger all possible events that ServiceNow might listen to
        searchInput.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        searchInput.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        searchInput.dispatchEvent(new KeyboardEvent('keyup', { 
            bubbles: true, 
            cancelable: true,
            key: templateName.charAt(templateName.length - 1)
        }));
        
        // Simulate pressing Enter to trigger search
        searchInput.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true
        }));
        
        searchInput.dispatchEvent(new KeyboardEvent('keypress', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true
        }));
        
        searchInput.dispatchEvent(new KeyboardEvent('keyup', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true
        }));

        console.log('Search triggered, waiting for results...');
        
        // Add explicit delay to handle lagging UI as requested
        await sleep(3000);

        // Wait for ServiceNow to process and display results
        await waitForResultsToSettle(searchInput, preSearchState, 12000);

        // Check if results exist, with retry for stale data
        let result = { success: false, exists: false, link: 'N/A' };
        
        // Try up to 5 times to get a "fresh" result
        for (let i = 0; i < 5; i++) {
            result = await checkSearchResults(templateName, searchInput);
            
            // STALE CHECK 1: DOM Attribute
            // If the result says it found a row, but that row is marked stale -> RETRY
            if (result.isStaleRow) {
                console.log(`Attempt ${i+1}: Stale result detected (Row flagged as 'previous'). Retrying...`);
                await sleep(500);
                continue;
            }

            // STALE CHECK 2: ID Match (Legacy check)
            if (result.exists && preSearchState.id) {
                if (result.link && result.link.includes(preSearchState.id)) {
                    console.log(`Attempt ${i+1}: Stale result detected (Link contains previous ID). Retrying...`);
                    await sleep(500);
                    continue;
                }
            }
            
            // If we found a match (exists=true) and passed the stale check:
            if (result.exists) break;
            
            // If we didn't find a match (exists=false):
            const listPrefix = deriveListPrefixFromSearchInput(searchInput);
            if (hasNoRecordsToDisplay(listPrefix)) {
                break;
            }
            
             console.log(`Attempt ${i+1}: Rows exist but no match found. Search might be pending. Retrying...`);
             await sleep(500);
        }
        
        console.log('Final Search result:', result);
        return result;
        
    } catch (error) {
        console.error('Error in performSearch:', error);
        return {
            success: false,
            error: 'Search failed: ' + error.message
        };
    }
}

function markRowsAsStale(listPrefix) {
    let rows = [];
    if (listPrefix) {
        rows = document.querySelectorAll(`tr[id^="row_${listPrefix}"]`);
    } else {
        rows = document.querySelectorAll('tbody.list2_body tr, tbody tr.list_row, tr.list_row');
    }
    
    rows.forEach(row => {
        row.setAttribute('data-search-stale', 'true');
        // Add visual indicator for debugging (optional, can remove later)
        row.style.opacity = '0.5'; 
    });
    console.log(`Marked ${rows.length} rows as stale`);
}

function normalizeText(value) {
    return (value || '')
        .replace(/\u00A0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function deriveListPrefixFromSearchInput(searchInput) {
    const id = searchInput?.id || '';
    // Example: sn_doc_template_table_header_search_control -> sn_doc_template
    const match = id.match(/^(.*)_table_header_search_control$/);
    return match ? match[1] : null;
}

function isElementVisible(el) {
    return !!(el && (el.offsetParent !== null || el.getClientRects?.().length));
}

function hasNoRecordsToDisplay(listPrefix) {
    // Common ServiceNow empty-state containers
    const candidates = [];
    if (listPrefix) {
        candidates.push(
            document.querySelector(`#${listPrefix}_hide_empty`),
            document.querySelector(`#${listPrefix}_empty`)
        );
    }
    candidates.push(
        document.querySelector('.list_hide_empty'),
        document.querySelector('.list_no_records'),
        document.querySelector('.list2_empty'),
        document.querySelector('[class*="no-records"]'),
        document.querySelector('[class*="empty"]')
    );

    for (const el of candidates) {
        if (!isElementVisible(el)) continue;
        const text = normalizeText(el.textContent).toLowerCase();
        if (text.includes('no records to display') || text.includes('no records')) {
            return true;
        }
    }

    // Fallback: scan visible elements for the exact phrase
    const phrase = 'no records to display';
    const nodes = document.querySelectorAll('div, span, td');
    for (let i = 0; i < nodes.length && i < 800; i++) {
        const el = nodes[i];
        if (!isElementVisible(el)) continue;
        const text = normalizeText(el.textContent).toLowerCase();
        if (text === phrase || text.includes(phrase)) {
            return true;
        }
    }
    return false;
}

async function waitForResultsToSettle(searchInput, preSearchState, timeoutMs = 10000) {
    const listPrefix = deriveListPrefixFromSearchInput(searchInput);
    const startedAt = Date.now();
    let stableCount = 0;

    while (Date.now() - startedAt < timeoutMs) {
        // 1. Check for loading indicators (ServiceNow specific)
        const loading = document.querySelector('.loading-container, .list_loading_overlay, .loading_indicator');
        if (loading && isElementVisible(loading)) {
            await sleep(250);
            continue;
        }

        // 2. Check state change
        const currentState = getCurrentTableState(listPrefix);
        
        const typeChanged = currentState.type !== preSearchState.type;
        const idChanged = currentState.id !== preSearchState.id;
        const countChanged = currentState.count !== preSearchState.count;
        
        // If "No records" state remains "No records", we might need to rely on the fact that we cleared the input first.
        // But performSearch clears input -> waits 1s -> types new input.
        // During clear input, the table might have reset to "All records" (type: rows).
        // So preSearchState (captured before clear) might be "rows".
        // If we captured preSearchState BEFORE clearing:
        //   Old: Result A (rows)
        //   Clear: All (many rows)
        //   Type B: Result B (rows)
        // Ideally we should have captured state AFTER clear? 
        // No, performSearch logic:
        //   1. Capture State (Result A)
        //   2. Clear Input
        //   3. Wait 1s (Table becomes All Records? Or stays A until enter?)
        //      If auto-search on clear: Table becomes All Records.
        //      If manual: Table stays A.
        //   4. Type B. Enter.
        //   5. Wait for change from Result A.
        
        // If Step 3 did not change table (because no Enter), table is still Result A.
        // Then we search B. Table becomes Result B.
        // ID changes A -> B. Detected.
        
        // What if A -> No Records? Detected.
        // What if No Records -> B? Detected.

        if (typeChanged || idChanged || countChanged) {
            // Give it a moment to ensure it's not mid-render
            stableCount++;
            if (stableCount > 2) { // ~500ms of stability
                return;
            }
        } else {
            stableCount = 0;
        }

        await sleep(200);
    }
    console.warn('Timed out waiting for results to change');
}

async function checkSearchResults(templateName, searchInput) {
    console.log('Checking search results for:', templateName);

    const wanted = normalizeText(templateName);
    const listPrefix = deriveListPrefixFromSearchInput(searchInput);

    // 1) Fast path: empty state
    if (hasNoRecordsToDisplay(listPrefix)) {
        console.log('No records to display detected');
        return {
            success: true,
            exists: false,
            link: 'N/A'
        };
    }
    
    // 2) Gather rows from the specific list, if we can infer it
    let tableRows = [];
    if (listPrefix) {
        tableRows = Array.from(document.querySelectorAll(`tr[id^="row_${listPrefix}"]`));
        console.log(`Found ${tableRows.length} rows for list prefix: ${listPrefix}`);
    }
    if (!tableRows || tableRows.length === 0) {
        // Fallback for other list renderings
        tableRows = Array.from(document.querySelectorAll('tbody.list2_body tr, tbody tr.list_row, tr.list_row'));
        console.log(`Found ${tableRows.length} rows using fallback selectors`);
    }

    if (!tableRows || tableRows.length === 0) {
        // If not empty-state and still no rows, treat as not found
        return {
            success: true,
            exists: false,
            link: 'N/A'
        };
    }

    // 3) Check each row for exact match.
    // ServiceNow truncates long names in the cell; use title/aria-label when available.
    for (let row of tableRows) {
        if (row.closest('thead')) continue;

        // In ServiceNow list2, the Name column is usually the first td and contains an <a class="linked">.
        const nameLinkCandidates = row.querySelectorAll('td:first-child a, a.linked, td a.linked, td a');
        for (const linkEl of nameLinkCandidates) {
            if (!linkEl) continue;
            const displayed = normalizeText(linkEl.textContent);
            const titled = normalizeText(linkEl.getAttribute('title'));
            const aria = normalizeText(linkEl.getAttribute('aria-label'));
            const valueToCompare = titled || aria || displayed;

            if (!valueToCompare) continue;

            if (valueToCompare === wanted) {
                console.log('✓ Found exact match!');
                
                // CHECK IF STALE
                const isStale = row.getAttribute('data-search-stale') === 'true';
                
                const link = await extractLink(row, linkEl);
                return { 
                    success: true, 
                    exists: true, 
                    link, 
                    isStaleRow: isStale 
                };
            }
        }
    }

    // No exact match found.
    // If there are rows but none match exactly, treat as not found.
    // Warning: If we don't find a match, it might be because the name is truncated differently than we expect.
    console.log('✗ No exact match found for:', templateName);
    return {
        success: true,
        exists: false,
        link: 'N/A'
    };
}



async function extractLink(row, nameCell) {
    try {
        const buildLink = (table, sysId) => `${window.location.origin}/nav_to.do?uri=${table}.do?sys_id=${sysId}`;

        const sysIdFromRow = () => {
            const sysIdAttr = row.getAttribute('sys_id') || row.getAttribute('data-sys_id') || '';
            if (sysIdAttr && /^[0-9a-f]{32}$/i.test(sysIdAttr)) return sysIdAttr;

            const rowId = row.id || '';
            // Example: row_sn_doc_template_d1e4c66b9349b610606bf02eb903d6b1
            const match = rowId.match(/^row_([a-zA-Z0-9_]+)_([0-9a-f]{32})/i);
            if (match) return match[2];
            return '';
        };

        const tableFromRow = () => {
            const rowId = row.id || '';
            const match = rowId.match(/^row_([a-zA-Z0-9_]+)_([0-9a-f]{32})/i);
            if (match) return match[1];
            return getTableName();
        };

        // Method 1: If nameCell itself is the anchor, use it
        if (nameCell && nameCell.tagName === 'A') {
            const href = nameCell.getAttribute('href') || '';
            if (href) return new URL(href, window.location.origin).href;
            if (nameCell.href) return nameCell.href;
        }

        // Method 2: Find the first anchor in the row (Name column)
        const anchorTag = row.querySelector('td:first-child a, a.linked, td a');
        if (anchorTag) {
            const href = anchorTag.getAttribute('href') || '';
            if (href) return new URL(href, window.location.origin).href;
            if (anchorTag.href) return anchorTag.href;
        }

        // Method 3: Look for data attributes that might contain the sys_id
        const sysId = sysIdFromRow();
        if (sysId) {
            const table = tableFromRow() || 'sn_doc_template';
            return buildLink(table, sysId);
        }

        return 'Link unavailable';

    } catch (error) {
        console.error('Error extracting link:', error);
        return 'Error extracting link';
    }
}

function getTableName() {
    // Try to determine the table name from the URL or page
    const urlParams = new URLSearchParams(window.location.search);
    const table = urlParams.get('table') || urlParams.get('sysparm_table');
    
    if (table) return table;

    // Look for table name in the page
    const tableElement = document.querySelector('[data-table], [table]');
    if (tableElement) {
        return tableElement.getAttribute('data-table') || tableElement.getAttribute('table');
    }

    return 'sn_doc_template'; // Default for Document Templates
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Helper function to simulate right-click and copy URL
async function simulateRightClickCopy(element) {
    try {
        // Create and dispatch right-click event
        const rightClickEvent = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 2
        });
        
        element.dispatchEvent(rightClickEvent);
        
        // Wait a bit for context menu
        await sleep(200);
        
        // Try to read from clipboard (requires permission)
        try {
            const clipboardText = await navigator.clipboard.readText();
            if (clipboardText && clipboardText.startsWith('http')) {
                return clipboardText;
            }
        } catch (e) {
            console.log('Could not read clipboard:', e);
        }
        
        return null;
    } catch (error) {
        console.error('Error in simulateRightClickCopy:', error);
        return null;
    }
}
