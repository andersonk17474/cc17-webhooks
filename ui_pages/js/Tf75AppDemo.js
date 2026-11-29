/**
 * service now ui page demo app
 * three four seven five
 * nov 2026
 * client script
 * details tbd
 * 
 */

function tf75Ping() {
    var out = document.getElementById('tf75_ping_out');
    out.textContent = 'Calling...';
    var ga = new GlideAjax('Tf75ApplicationAJaxAccess');
    ga.addParam('sysparm_name', 'ping');
    ga.getXMLAnswer(function (answer) {
        out.textContent = answer ? answer : 'No response (empty answer)';
    });
}