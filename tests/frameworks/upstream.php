<?php
use Illuminate\Config\Repository;
use Illuminate\Foundation\Application;
use Illuminate\Support\Facades\Facade;
use Laravel\Ai\AiServiceProvider;
use Laravel\Ai\Agents\SummarizeAgent;
use Laravel\Ai\Agents\ConversationTitleAgent;

require __DIR__.'/vendor/autoload.php';
$app = new Application(__DIR__);
$app->instance('config', new Repository([
    'app' => ['env'=>'testing'],
    'ai'=>['default'=>'openai','providers'=>['openai'=>[
        'driver'=>'openai','url'=>getenv('OPENAI_BASE_URL'),'key'=>getenv('OPENAI_API_KEY'),'store'=>false,
    ]]],
]));
Facade::setFacadeApplication($app);
$app->register(AiServiceProvider::class);
echo (new ConversationTitleAgent)->prompt('My invoice was billed twice. How can I request an invoice correction?')->text, PHP_EOL;
echo (new SummarizeAgent(1))->prompt('The dispatch team shipped 164 packages. All packages were delivered. Include the shipment count.')->text, PHP_EOL;
