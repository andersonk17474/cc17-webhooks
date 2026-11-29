/**

ajax endpoint for ui page
@class  Tf75ApplicationAJaxAccess
nov 28 2026
*/


var Tf75ApplicationAJaxAccess = Class.create();
Tf75ApplicationAJaxAccess.prototype = Object.extendsObject(AbstractAjaxProcessor, {

    type: 'Tf75ApplicationAJaxAccess',

    ping: function () {
        return JSON.stringify({
            ok: true,
            user: gs.getUserName(),
            time: new GlideDateTime().getValue()
        });
    }
});