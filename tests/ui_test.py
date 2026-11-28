"""Teste da interface em modo demo (FM9 simulada), com Chromium/Chrome via Playwright.

Uso: python3 tests/ui_test.py <url-da-app> <pasta-para-capturas>
"""
import os
import sys
from playwright.sync_api import sync_playwright

url, outdir = sys.argv[1], sys.argv[2]
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    page = browser.new_page(viewport={"width": 1440, "height": 900}, locale="en-US")
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto(url)
    page.screenshot(path=f"{outdir}/0-inicio.png")

    page.click("#btnDemo")
    page.wait_for_selector("#main:not(.hidden)")
    page.wait_for_function("document.querySelector('#presetName').textContent === 'Clean Machine'")
    page.wait_for_function("document.querySelectorAll('#blocks .block').length > 3")
    assert page.inner_text("#devInfo") == "FM9 · firmware 12.00", page.inner_text("#devInfo")
    page.wait_for_function("document.querySelector('#bpm').textContent === '120'")

    # nomes dos presets a serem lidos
    page.wait_for_function("[...document.querySelectorAll('#presetList li .name')].filter(e => e.textContent !== '…').length === 512", timeout=30000)

    # mudar de cena
    page.click(".scene[data-scene='3']")
    page.wait_for_function("document.querySelector(\".scene[data-scene='3']\").classList.contains('current')")
    page.wait_for_timeout(400)  # espera pelo estado dos blocos da nova cena

    # desligar o delay (cena 4: delay ligado na simulação)
    dly = "#blocks .block[data-id='70']"
    was_bypassed = "bypassed" in page.get_attribute(dly, "class")
    page.click(f"{dly} [data-bypass]")
    page.wait_for_timeout(400)
    assert ("bypassed" in page.get_attribute(dly, "class")) != was_bypassed, "bypass não mudou"

    # mudar o canal do amp para D
    page.click("#blocks .block[data-id='58'] button[data-ch='3']")
    page.wait_for_timeout(400)
    assert "sel" in page.get_attribute("#blocks .block[data-id='58'] button[data-ch='3']", "class")

    # mudar de preset pela lista e pelo teclado
    page.click("#presetList li[data-n='5']")
    page.wait_for_function("document.querySelector('#presetNum').textContent === 'PRESET 006'")  # numeração a partir de 1
    page.keyboard.press("ArrowRight")
    page.wait_for_function("document.querySelector('#presetNum').textContent === 'PRESET 007'")

    # mudar o nome do preset e de uma cena
    page.dblclick("#presetName")
    page.fill("#presetName input", "TESTE APP")
    page.keyboard.press("Enter")
    page.wait_for_function("document.querySelector('#presetName').textContent === 'TESTE APP'")
    page.dblclick(".scene[data-scene='1']")
    page.fill(".scene[data-scene='1'] input", "CENA DOIS")
    page.keyboard.press("Enter")
    page.wait_for_function("document.querySelector(\".scene[data-scene='1'] .sname\").textContent === 'CENA DOIS'", timeout=5000)
    assert "Save preset" in page.inner_text("#gridMsg")

    # procurar
    page.fill("#presetSearch", "plexi")
    visible = page.eval_on_selector_all("#presetList li:not(.hidden)", "els => els.length")
    assert 0 < visible < 512, visible
    page.fill("#presetSearch", "")

    # tempo e afinador
    page.click("#btnTempoUp")
    page.wait_for_timeout(200)
    assert page.inner_text("#bpm") == "121"
    page.click("#btnTuner")
    page.wait_for_function("document.querySelector('#tunerNote').textContent === 'E'")

    # looper
    page.click("[data-looper='record']")
    page.wait_for_function("document.querySelector('#looperStatus').textContent.includes('recording')")

    page.wait_for_timeout(500)
    page.screenshot(path=f"{outdir}/1-principal.png")

    # ---- grelha: pôr um bloco, ligar, apagar, guardar
    page.wait_for_selector("#grid .gcell.block-cell[data-cell='14']")
    n_cables = lambda: page.eval_on_selector_all("#grid .grid-cables path", "els => els.length")
    before = n_cables()
    page.click("#grid .gcell[data-cell='15']")  # célula vazia (linha 4, coluna 3) -> diálogo
    page.wait_for_selector("#addBlock[open]")
    page.fill("#addBlock [data-search]", "flanger")
    page.click("#addBlock .add-item")
    page.wait_for_selector("#grid .gcell.block-cell[data-cell='15']")
    page.click("#gridTools [data-tool='link']")
    page.click("#grid .gcell[data-cell='8']")
    page.click("#grid .gcell[data-cell='15']")
    page.wait_for_function(f"document.querySelectorAll('#grid .grid-cables path').length > {before}")
    # cabo comprido: Flanger (col 3) -> Out (col 9, linha 3)? linha diferente -> shunts na linha 4
    page.click("#grid .gcell[data-cell='15']")
    page.click("#grid .gcell[data-cell='50']")
    page.wait_for_selector("#grid .gcell.shunt[data-cell='21']")
    page.screenshot(path=f"{outdir}/5-grelha.png")
    page.click("#gridTools [data-tool='delete']")
    page.click("#grid .gcell[data-cell='21']")
    assert "confirm" in page.inner_text("#gridMsg")
    page.click("#grid .gcell[data-cell='21']")
    page.wait_for_selector("#grid .gcell[data-cell='21']:not(.shunt)")
    # mover: ferramenta (clicar origem e destino) e arrastar com o rato
    page.click("#gridTools [data-tool='move']")
    page.click("#grid .gcell[data-cell='15']")
    assert "Row" in page.inner_text("#gridMsg")
    page.click("#grid .gcell[data-cell='17']")
    page.wait_for_selector("#grid .gcell.block-cell[data-cell='17']", timeout=8000)
    page.click("#gridTools [data-tool='edit']")
    page.drag_and_drop("#grid .gcell[data-cell='17']", "#grid .gcell[data-cell='22']")
    page.wait_for_selector("#grid .gcell.block-cell[data-cell='22']", timeout=8000)
    assert "moved" in page.inner_text("#gridMsg")
    # copiar o Amp e colar numa célula vazia -> Amp 2
    page.click("#gridTools [data-tool='copy']")
    page.click("#grid .gcell[data-cell='14']")
    page.wait_for_function("document.querySelector('#gridMsg').textContent.includes('copied')")
    page.click("#gridTools [data-tool='paste']")
    page.click("#grid .gcell[data-cell='5']")
    page.wait_for_selector("#grid .gcell.block-cell[data-cell='5']", timeout=8000)
    assert "Amp 2" in page.get_attribute("#grid .gcell[data-cell='5']", "title")

    # menu do botão direito: pôr um Chorus numa célula vazia e fazer bypass a um bloco
    page.click("#grid .gcell[data-cell='30']", button="right")
    page.wait_for_selector(".ctx-root")
    page.hover(".ctx-root .ctx-item:has-text('Chorus')")
    page.wait_for_selector(".ctx-item.open .ctx-menu")
    page.screenshot(path=f"{outdir}/10-menu-direito.png")
    page.click(".ctx-item.open .ctx-menu .ctx-item:not(.disabled)")
    page.wait_for_selector("#grid .gcell.block-cell[data-cell='30']", timeout=8000)
    assert "Chorus" in page.get_attribute("#grid .gcell[data-cell='30']", "title")
    was = "bypassed" in (page.get_attribute("#grid .gcell[data-cell='30']", "class") or "")
    page.click("#grid .gcell[data-cell='30']", button="right")
    page.click(".ctx-root .ctx-item:has-text('Bypass'), .ctx-root .ctx-item:has-text('Engage')")
    page.wait_for_function(f"document.querySelector(\"#grid .gcell[data-cell='30']\").classList.contains('bypassed') === {str(not was).lower()}", timeout=5000)
    page.click("#grid .gcell[data-cell='30']", button="right")
    page.keyboard.press("Escape")
    assert page.query_selector(".ctx-root") is None
    # submenu encostado ao menu principal
    page.click("#grid .gcell[data-cell='31']", button="right")
    page.hover(".ctx-root .ctx-item:has-text('Parametric EQ')")
    gap = page.evaluate("() => { const li = document.querySelector('.ctx-item.open'); return li.querySelector('.ctx-menu').getBoundingClientRect().left - li.getBoundingClientRect().right; }")
    assert abs(gap) < 6, gap
    page.click(".ctx-item.open .ctx-menu .ctx-item:not(.disabled)")
    page.wait_for_selector("#grid .gcell.block-cell[data-cell='31']", timeout=8000)
    page.click("#gridTools [data-tool='edit']")
    page.click("#grid .gcell[data-cell='31']")
    page.wait_for_timeout(600)
    if not page.query_selector("#editor .ed-missing"):
        page.wait_for_selector("#editor .peq-graph canvas")
        assert page.query_selector_all("#editor .peq-band").__len__() == 5
        page.hover("#editor .peq-graph canvas")
        assert "Hz" in page.inner_text("#editor .peq-readout")
        page.screenshot(path=f"{outdir}/11-peq.png")
    page.keyboard.press("Escape")

    # guardar cópia noutro número (com aviso quando não está vazio)
    page.click("#gridTools [data-savecopy]")
    page.fill("#gridMsg [data-n]", "2")
    page.click("#gridMsg [data-go]")
    assert "replaced" in page.inner_text("#gridMsg")
    page.click("#gridMsg [data-go]")
    page.wait_for_function("document.querySelector('#gridMsg').textContent.includes('Copy saved to preset 002')")
    page.click("#gridTools [data-tool='edit']")

    # importar uma IR (.syx): só se for indicado um ficheiro em IR_SYX (uma IR da FM9 exportada pelo Cab-Lab)
    ir_syx = os.environ.get("IR_SYX")
    if ir_syx and os.path.exists(ir_syx):
        page.click("#btnIR")
        page.wait_for_selector("#irDialog[open]")
        page.click("#irDialog [data-free]")
        page.wait_for_function("document.querySelector('#irDialog [data-slot]').value === '6'")
        page.set_input_files("#irDialog [data-files]", ir_syx)
        page.click("#irDialog [data-import]")
        page.wait_for_function("document.querySelector('#irDialog [data-log]').textContent.includes('User Cab 6')", timeout=10000)
        page.screenshot(path=f"{outdir}/6-irs.png")
        page.keyboard.press("Escape")

    page.click("#gridTools [data-save]")
    page.click("#gridMsg [data-yes]")
    page.wait_for_function("document.querySelector('#gridMsg').textContent.includes('saved')")
    page.click("#gridTools [data-tool='edit']")

    # editor de parâmetros do Amp (precisa de f9-params.json na pasta servida)
    page.click("#blocks .block[data-id='58'] .bname")
    page.wait_for_selector("#editor:not(.hidden)")
    if page.query_selector("#edTabs"):
        page.wait_for_function("document.querySelectorAll('#edTabs .tab').length > 3")
        tabs = page.eval_on_selector_all("#edTabs .tab", "els => els.map(e => e.textContent)")
        assert "Preamp" in tabs, tabs
        page.wait_for_selector("#edControls .ctl")
        first = page.query_selector("#edControls .ctl-knob")
        param = first.get_attribute("data-param")
        rng = first.query_selector("input[type=range]")
        rng.evaluate("(r) => { r.value = 1000; r.dispatchEvent(new Event('input')); }")
        page.wait_for_function(f"document.querySelector(\"#edControls .ctl[data-param='{param}'] .ctl-text\").textContent === '10.00'")
        page.click("#edTabs .tab:text('Speaker')")
        page.wait_for_selector("#edControls .ctl-select select")
        page.wait_for_timeout(400)
        page.screenshot(path=f"{outdir}/4-editor-amp.png")
        page.keyboard.press("Escape")
        page.wait_for_selector("#editor.hidden", state="attached")

        # bloco Cab: escolher uma IR de Factory 1 com um clique
        page.click("#blocks .block[data-id='62'] .bname")
        page.wait_for_selector("#edTypeSel:not(.hidden)")
        page.select_option("#edTypeSel", "0")  # LEGACY (com Bank + IR); DYNA-CAB tem outro ecrã
        page.wait_for_timeout(800)
        page.click("#edTabs .tab:text-is('Cab')")
        page.wait_for_selector("#edControls .ctl-irpick button", timeout=8000)
        page.click("#edControls .ctl-irpick button")
        page.wait_for_selector("#irPicker[open]")
        page.click("#irPicker [data-bank='0']")
        page.fill("#irPicker [data-search]", "Pig 160")
        page.click("#irPicker .ir-item")
        page.wait_for_selector("#irPicker:not([open])", state="attached")
        page.wait_for_function("document.querySelector('#edControls .ctl-irpick .ir-name').textContent.includes('Pig 160')", timeout=5000)
        page.wait_for_timeout(1200)  # depois de reler o valor da FM9 continua a ser a mesma IR (#3, valor 2)
        assert page.inner_text("#edControls .ctl-irpick .ir-name") == "#3 1x4 Pig 160", page.inner_text("#edControls .ctl-irpick .ir-name")
        page.click("#edControls .ctl-irpick button")
        page.click("#irPicker [data-bank='2']")
        page.wait_for_timeout(300)
        page.screenshot(path=f"{outdir}/7-escolher-ir.png")
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
    else:
        assert "parameter descriptions are missing" in page.inner_text("#editor")
        page.screenshot(path=f"{outdir}/4-editor-sem-dados.png")
        page.keyboard.press("Escape")

    page.click("#btnLog")
    page.wait_for_timeout(400)
    assert "->" in page.inner_text("#logBody")
    page.screenshot(path=f"{outdir}/2-monitor-midi.png")

    page.set_viewport_size({"width": 1024, "height": 760})
    page.click("#btnLog")
    page.wait_for_timeout(300)
    page.screenshot(path=f"{outdir}/3-janela-pequena.png", full_page=True)

    # Setup e Controladores abrem no editor (com páginas, ou com o botão para voltar a ler)
    page.click("#btnSetup")
    page.wait_for_function("document.querySelector('#editor .ed-title')?.textContent === 'Global'")
    assert page.query_selector("#editor #edTabs .tab") or page.query_selector("#editor [data-setup]")
    page.click("#btnControllers")
    page.wait_for_function("document.querySelector('#editor .ed-title')?.textContent === 'Controllers'")
    page.keyboard.press("Escape")

    # backup: guardar o preset atual num .syx
    page.click("#btnBackup")
    page.wait_for_selector("#backupDialog[open]")
    with page.expect_download(timeout=15000) as dl:
        page.click("#backupDialog [data-current]")
    assert dl.value.suggested_filename.endswith(".syx"), dl.value.suggested_filename
    page.wait_for_function("document.querySelector('#backupDialog [data-status]').textContent.includes('Saved')")
    page.screenshot(path=f"{outdir}/12-backup.png")
    page.keyboard.press("Escape")

    # preparar a edição dos blocos: ficheiro errado e depois o FM9-Edit.exe (se existir nesta máquina)
    import os
    page.set_viewport_size({"width": 1440, "height": 900})
    page.click("#btnSettings")
    page.click("#btnDefsSetup")
    page.wait_for_selector("#defsDialog[open]")
    page.set_input_files("#defsDialog [data-exe]", __file__)
    page.click("#defsDialog [data-start]")
    page.wait_for_function("document.querySelector('#defsDialog [data-status]').textContent.includes('not FM9-Edit')")
    exe = os.environ.get("FM9_EDIT_EXE")
    if exe and os.path.exists(exe):
        page.set_input_files("#defsDialog [data-exe]", exe)  # pode ser o instalador oficial
        page.click("#defsDialog [data-start]")
        page.wait_for_function("document.querySelector('#defsDialog [data-status]').textContent.includes('%')", timeout=20000)
        page.screenshot(path=f"{outdir}/9-ler-definicoes.png")
        page.wait_for_function("/Done|Nothing could be matched/.test(document.querySelector('#defsDialog [data-status]').textContent)", timeout=120000)
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")

    # mudar de língua: português, espanhol e francês, e voltar ao inglês
    page.set_viewport_size({"width": 1440, "height": 900})
    for code, connect, scenes in (("pt", "Ligar", "Cenas"), ("es", "Conectar", "Escenas"), ("fr", "Connecter", "Scènes")):
        page.click("#btnSettings")
        page.select_option("#language", code)
        page.wait_for_load_state("load")
        page.wait_for_function(f"document.querySelector('#btnConnect')?.textContent.trim() === '{connect}'", timeout=10000)
        page.click("#btnDemo")
        page.wait_for_selector("#main:not(.hidden)")
        page.wait_for_function("document.querySelector('#presetName').textContent.length > 0")
        page.wait_for_timeout(300)
        assert scenes.lower() in page.inner_text("#main").lower(), code
        page.screenshot(path=f"{outdir}/8-lang-{code}.png")
        page.click("#btnDemo")
    page.click("#btnSettings")
    page.select_option("#language", "en")
    page.wait_for_load_state("load")
    page.wait_for_selector("#btnConnect")
    assert page.inner_text("#btnConnect").strip() == "Connect"

    browser.close()

if errors:
    print("ERROS NA CONSOLA:", *errors, sep="\n  ")
    sys.exit(1)
print("Interface OK")
